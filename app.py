from flask import Flask, render_template, request
from flask_socketio import SocketIO, emit
from datetime import datetime
import sqlite3
import os

app = Flask(__name__)
app.config['SECRET_KEY'] = 'student-chat-secret'
socketio = SocketIO(app, cors_allowed_origins='*')

clients = {}  # sid -> username

DB_PATH = "chat_history.db"
MAX_HISTORY = 200

def init_db():
    if not os.path.exists(DB_PATH):
        with sqlite3.connect(DB_PATH) as conn:
            conn.execute("""
                CREATE TABLE messages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    ts TEXT,
                    user TEXT,
                    text TEXT
                )
            """)

def save_message(ts, user, text):
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("INSERT INTO messages (ts, user, text) VALUES (?, ?, ?)", (ts, user, text))
        conn.execute(f"""
            DELETE FROM messages
            WHERE id NOT IN (SELECT id FROM messages ORDER BY id DESC LIMIT {MAX_HISTORY})
        """)

def load_latest_messages():
    with sqlite3.connect(DB_PATH) as conn:
        result = conn.execute("SELECT ts, user, text FROM messages ORDER BY id ASC").fetchall()
        return [{'ts': ts, 'user': user, 'text': text} for ts, user, text in result]

@app.route('/')
def index():
    return render_template('index.html')

def current_usernames():
    return sorted(set(clients.values()))

def broadcast_client_count():
    socketio.emit('update_count', {'count': len(clients), 'users': current_usernames()})


def broadcast_user_list():
    # Authoritative list for clients to render only currently online users
    socketio.emit('update_users', {'users': current_usernames()})

@socketio.on('connect')
def handle_connect(auth):  # Add the 'auth' arg
    emit('request_username')
    broadcast_client_count()

@socketio.on('set_username')
def handle_set_username(data):
    username = data.get('username', f"Anon{str(request.sid)[:4]}")
    clients[request.sid] = username
    history = load_latest_messages()
    emit('chat_history', history)
    ts = datetime.now().strftime("%H:%M:%S")
    join_msg = f"{username} joined the chat"
    save_message(ts, "Server", join_msg)
    emit('server_message', {'ts': ts, 'text': join_msg}, broadcast=True)
    broadcast_client_count()
    broadcast_user_list()

@socketio.on('send_message')
def handle_message(data):
    text = data.get('text', '').strip()
    username = clients.get(request.sid, "Anon")
    if not text:
        return
    ts = datetime.now().strftime("%H:%M:%S")
    save_message(ts, username, text)
    socketio.emit('chat_message', {'ts': ts, 'user': username, 'text': text})

@socketio.on('disconnect')
def handle_disconnect():
    username = clients.pop(request.sid, None)
    broadcast_client_count()
    if username:
        ts = datetime.now().strftime("%H:%M:%S")
        leave_msg = f"{username} left the chat"
        save_message(ts, "Server", leave_msg)
        emit('server_message', {'ts': ts, 'text': leave_msg}, broadcast=True)
    # Always broadcast updated list after disconnect event processed
    broadcast_user_list()

if __name__ == '__main__':
    init_db()
    socketio.run(app, host='0.0.0.0', port=5000)
 
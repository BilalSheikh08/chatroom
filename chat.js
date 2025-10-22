(function () {
  // DOM elements
  const usernameInput = document.getElementById('username');
  const joinBtn = document.getElementById('joinBtn');
  const messagesEl = document.getElementById('messages');
  const messageForm = document.getElementById('messageForm');
  const messageInput = document.getElementById('messageInput');
  const clientCountEl = document.getElementById('clientCount');

  // Optional UI helpers
  const emptyState = document.getElementById('emptyState');
  const typing = document.getElementById('typing');
  const unreadBadge = document.getElementById('unreadBadge');
  const toastStack = document.getElementById('toastStack');

  // People list elements/state
  const peopleList = document.getElementById('peopleList');
  let youRow = peopleList ? peopleList.querySelector('.person.me') : null;
  const users = new Set(); // currently online remote users (excluding "You")

  function initialOf(name) {
    return (name || '?').trim().charAt(0).toUpperCase();
  }

  function slugId(name) {
    return `p-${(name || '')
      .toLowerCase()
      .trim()
      .replace(/\s+/g, '-')
      .replace(/[^a-z0-9\-]/g, '')}`;
  }

  function upsertPerson(name) {
    if (!peopleList || !name || name === 'Server') return;
    if (name === window.__myName) return; // Your own entry handled separately
    const id = slugId(name);
    let li = document.getElementById(id);
    if (!li) {
      li = document.createElement('li');
      li.id = id;
      li.className = 'person';
      li.innerHTML = `<span class="avatar">${initialOf(name)}</span><span class="name">${name}</span>`;
      peopleList.appendChild(li);
    } else {
      const av = li.querySelector('.avatar');
      const nm = li.querySelector('.name');
      if (av) av.textContent = initialOf(name);
      if (nm) nm.textContent = name;
    }
    users.add(name);
  }

  function renderPeople() {
    if (!peopleList) return;
    // Remove DOM rows for users no longer online
    const rows = peopleList.querySelectorAll('li.person');
    rows.forEach(li => {
      const nmEl = li.querySelector('.name');
      const nm = nmEl ? nmEl.textContent : '';
      if (nm && !users.has(nm) && nm !== window.__myName) li.remove();
    });
  }

  function removePerson(name) {
    if (!peopleList || !name) return;
    const id = slugId(name);
    const li = document.getElementById(id);
    if (li) li.remove();
    users.delete(name);
  }

  function ensureYouRow() {
    if (!peopleList) return null;
    if (!youRow) {
      youRow = document.createElement('li');
      youRow.className = 'person me';
      youRow.innerHTML = `<span class="avatar">U</span><span class="name">You (you)</span>`;
      // Insert at the top
      peopleList.prepend(youRow);
    } else {
      // keep it as the first item
      peopleList.prepend(youRow);
    }
    return youRow;
  }
  function setYou(name) {
    const row = ensureYouRow();
    if (!row) return;
    const avatar = row.querySelector('.avatar');
    const label = row.querySelector('.name');
    if (avatar) avatar.textContent = initialOf(name || 'You');
    if (label) label.textContent = name ? `${name} (you)` : 'You (you)';
    row.classList.add('me');
  }

  // Ensure Socket.IO client is available
  if (typeof io !== 'function') {
    console.error('Socket.IO client not found. Ensure the <script src="...socket.io.min.js"> is loaded before chat.js');
    safeToast('Socket connection not available. Check console.');
    return;
  }

  // Connect
  const socket = io();

  // Helpers
  function safeToast(msg, timeout = 2000) {
    if (!toastStack) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    toastStack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(6px)';
      setTimeout(() => el.remove(), 300);
    }, timeout);
  }

  function scrollToBottom() {
    if (!messagesEl) return;
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function showEmptyStateIfNeeded() {
    if (!emptyState || !messagesEl) return;
    const hasMsg = messagesEl.querySelector('.message');
    emptyState.style.display = hasMsg ? 'none' : 'grid';
  }

  function createMessageRow({ ts, user, text, you = false, server = false }) {
    const row = document.createElement('div');
    row.className = 'message' + (you ? ' you' : '') + (server ? ' server' : '');
    if (!server) {
      const avatar = document.createElement('div');
      avatar.className = 'avatar';
      avatar.textContent = initialOf(user || '?');
      avatar.setAttribute('aria-label', `Avatar for ${user}`);
      row.appendChild(avatar);
    }
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.setAttribute('role', 'article');
    bubble.setAttribute('aria-label', server ? 'Server message' : `Message from ${user}`);
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = server ? ts || '' : `${user || 'Unknown'} • ${ts || ''}`;
    const body = document.createElement('div');
    body.className = 'text';
    body.textContent = text || '';
    bubble.appendChild(meta);
    bubble.appendChild(body);
    row.appendChild(bubble);
    return row;
  }

  // Connection events
  socket.on('connect', () => {
    if (joinBtn) joinBtn.disabled = false;
    if (clientCountEl) clientCountEl.textContent = 'Connected…';
  });

  socket.on('request_username', () => {
    if (usernameInput && !usernameInput.value.trim()) {
      usernameInput.focus();
      safeToast('Enter your name and click Join');
    }
  });

  // Update client count
  socket.on('update_count', (data) => {
    if (clientCountEl) {
      const n = (data && data.count) || 0;
      clientCountEl.textContent = `${n} online`;
    }
  });

  // Receive initial chat history
  socket.on('chat_history', (history = []) => {
    if (!messagesEl) return;
    messagesEl.innerHTML = '';
    history.forEach(({ ts, user, text }) => {
      const row = createMessageRow({ ts, user, text, you: false, server: user === 'Server' });
      messagesEl.appendChild(row);
      // Discover users from history
      if (user && user !== 'Server') {
        if (user === window.__myName) setYou(user);
        else upsertPerson(user);
      }
    });
    showEmptyStateIfNeeded();
    scrollToBottom();
  });

  // Server informational message
  socket.on('server_message', ({ ts, text }) => {
    if (!messagesEl) return;
    const row = createMessageRow({ ts, user: 'Server', text, server: true });
    messagesEl.appendChild(row);
    showEmptyStateIfNeeded();
    if (atBottom()) scrollToBottom(); else bumpUnread();

    // Parse join/leave messages: "<name> joined the chat" / "<name> left the chat"
    const joinMatch = text && text.match(/^(.+)\s+joined the chat$/i);
    const leaveMatch = text && text.match(/^(.+)\s+left the chat$/i);
    if (joinMatch) {
      const name = joinMatch[1].trim();
      if (name === window.__myName) setYou(name);
      else upsertPerson(name);
      renderPeople();
    }
    if (leaveMatch) {
      const name = leaveMatch[1].trim();
      removePerson(name);
      renderPeople();
    }
  });

  // New chat message
  socket.on('chat_message', ({ ts, user, text }) => {
    if (!messagesEl) return;
    const myName = window.__myName || null;
    const you = myName && user === myName;
    const row = createMessageRow({ ts, user, text, you });
    messagesEl.appendChild(row);
    showEmptyStateIfNeeded();
    if (atBottom()) scrollToBottom(); else bumpUnread();

    // If we see a sender we don't know yet, add them
    if (user && user !== 'Server' && user !== myName) {
      upsertPerson(user);
      renderPeople();
    }
  });

  // Join action
  if (joinBtn && usernameInput) {
    joinBtn.addEventListener('click', () => {
      const name = usernameInput.value.trim();
      if (!name) {
        safeToast('Please enter your name');
        usernameInput.focus();
        return;
      }
      window.__myName = name;
      setYou(name); // personalize "You" immediately
      socket.emit('set_username', { username: name });
      // Remove potential duplicate of your name from others list
      removePerson(name);
      renderPeople();
      safeToast(`Joined as ${name}`);
      if (messageInput) messageInput.focus();
    });
  }

  // Send message
  if (messageForm && messageInput) {
    messageForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = messageInput.value.trim();
      if (!text) {
        safeToast('Type something to send');
        return;
      }
      socket.emit('send_message', { text });
      messageInput.value = '';
      setTimeout(scrollToBottom, 20);
    });
  }

  // Typing hint (local only)
  let typingTimer;
  if (messageInput && typing) {
    messageInput.addEventListener('input', () => {
      typing.classList.remove('hidden');
      clearTimeout(typingTimer);
      typingTimer = setTimeout(() => typing.classList.add('hidden'), 900);
    });
  }

  // Unread tracking
  let unread = 0;
  function atBottom() {
    if (!messagesEl) return true;
    const diff = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight;
    return Math.abs(diff) < 4;
  }
  function bumpUnread() {
    unread++;
    if (unreadBadge) {
      unreadBadge.textContent = `${unread} new`;
      unreadBadge.classList.remove('hidden');
    }
  }
  function resetUnread() {
    unread = 0;
    if (unreadBadge) {
      unreadBadge.textContent = '0 new';
      unreadBadge.classList.add('hidden');
    }
  }
  if (messagesEl) {
    messagesEl.addEventListener('scroll', () => {
      if (atBottom()) resetUnread();
    });
  }

  // Server can optionally push a full online list (authoritative)
  socket.on('update_users', (payload) => {
    const serverList = Array.isArray(payload) ? payload : (payload && payload.users) || [];
    const me = window.__myName || (usernameInput && usernameInput.value.trim()) || '';

    // Clear only dynamic rows (keep the fixed you row reference for reuse)
    if (peopleList) {
      peopleList.querySelectorAll('li.person').forEach(li => li.remove());
    }

    // Recreate/ensure your row first if we know a name in this tab
    if (me) setYou(me);
    else ensureYouRow(); // keep a placeholder "You (you)" until user joins

    // Repopulate others from server list (excluding your name)
    users.clear();
    serverList.forEach(u => { if (u && u !== me) users.add(u); });
    Array.from(users).sort((a,b)=>a.localeCompare(b)).forEach(upsertPerson);
  });

  // Initial state
  showEmptyStateIfNeeded();
})();
'use strict';

const recover = document.getElementById('recover');
const edit = document.getElementById('edit');
const statusLine = document.querySelector('[role=status]');
const guestLink = document.getElementById('guestLink');
let recovered;
let busy = false;

async function submit(form, action) {
  if (busy) return;
  busy = true;
  const buttons = document.querySelectorAll('form button');
  buttons.forEach(button => { button.disabled = true; });
  const body = action === 'recover' ?
    { action, code:recover.elements.code.value.trim() } :
    { action, ...recovered, draft:Object.fromEntries(new FormData(edit)) };
  if (action === 'recover') {
    edit.hidden = true;
    recovered = null;
    recover.reset();
  }
  statusLine.textContent = 'Working…';
  try {
    const response = await fetch('/api/invitation-owner',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Invitation management is unavailable.');
    const url = new URL(result.url);
    if (url.origin !== location.origin || url.pathname !== '/api/free-invitation') {
      throw new Error('Invalid invitation link.');
    }
    if (action === 'recover') {
      for (const field of edit.querySelectorAll('textarea')) field.value = result.draft[field.name] || '';
      guestLink.href = url.href;
      edit.hidden = false;
    }
    recovered = { code:body.code, revision:result.revision };
    statusLine.textContent = action === 'recover' ? 'Invitation recovered.' : 'Updates saved. Your guest link is unchanged.';
  } catch (error) {
    statusLine.textContent = error.message;
  } finally {
    buttons.forEach(button => { button.disabled = false; });
    busy = false;
  }
}

for (const [form,action] of [[recover,'recover'],[edit,'update']]) {
  form.addEventListener('submit',event => {
    event.preventDefault();
    void submit(form,action);
  });
}

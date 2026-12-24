{
  const $ = (id) => document.getElementById(id);
  const PROBLEMS = {
    no_claude_key: 'The hotline has no Claude key yet. Add ANTHROPIC_API_KEY in the server settings.',
    daily_limit: 'The typing page has reached its limit for today, which protects the Claude credit.',
    no_call: 'The call ended because the server restarted. Start a new call.',
    still_answering: 'The hotline is still answering. Wait a moment.',
  };
  let busy = false;

  async function post(path, body = {}) {
    const reply = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const answer = await reply.json().catch(() => ({}));
    if (reply.status === 401) location.replace('/login/#try');
    if (!reply.ok) throw new Error(PROBLEMS[answer.error] ?? 'That did not work. Try again.');
    return answer;
  }
  function add(who, text) {
    const line = Object.assign(document.createElement('p'), { className: who, textContent: text });
    $('talk').append(line);
    $('talk').scrollTop = $('talk').scrollHeight;
    return line;
  }
  function wait(on) {
    busy = on;
    for (const b of document.querySelectorAll('button')) b.disabled = on;
  }
  const explain = (err) => { $('problem').textContent = err instanceof TypeError ? 'Could not reach the server. Check your connection and try again.' : err.message; };

  async function start() {
    wait(true);
    $('problem').textContent = '';
    $('talk').replaceChildren();
    try {
      const { greeting, phone_ending: ending } = await post('/api/call/start');
      add('soft', `Calling from a made-up number ending ${ending}`);
      add('them', greeting);
    } catch (err) {
      explain(err);
    }
    wait(false);
  }
  async function say(text) {
    if (busy || !text.trim()) return;
    wait(true);
    $('problem').textContent = '';
    add('you', text);
    const line = add('them', '…');
    try {
      const { reply, texts } = await post('/api/call/say', { text });
      line.textContent = reply;
      for (const body of texts) add('text', `Text message\n${body}`);
      $('talk').scrollTop = $('talk').scrollHeight;
    } catch (err) {
      line.remove();
      explain(err);
    }
    wait(false);
    $('words').focus();
  }
  $('speak').addEventListener('submit', (e) => {
    e.preventDefault();
    if (busy) return;
    const text = $('words').value;
    $('words').value = '';
    say(text);
  });
  for (const key of document.querySelectorAll('[data-say]')) key.addEventListener('click', () => say(key.dataset.say));
  $('again').addEventListener('click', start);
  start();
}

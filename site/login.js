{
  const PROBLEMS = {
    wrong_code: 'That code is not right.',
    too_many_tries: 'Too many wrong codes. Try again in ten minutes.',
    not_set_up: 'No access code has been set on the server yet. Add ACCESS_CODE in its settings.',
  };
  const form = document.getElementById('sign-in');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const problem = document.getElementById('problem');
    problem.textContent = '';
    try {
      const reply = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: document.getElementById('code').value.trim() }) });
      if (reply.ok) location.replace(location.hash === '#try' ? '/try/' : '/board/');
      else problem.textContent = PROBLEMS[(await reply.json()).error] ?? 'That did not work. Try again.';
    } catch {
      problem.textContent = 'Could not reach the server. Check your connection and try again.';
    }
  });
}

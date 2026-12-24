// For a browser with no automation attached: the page asks the bench's server
// for the next piece of code, runs it and posts the answer.
export async function obey() {
  for (;;) {
    const response = await fetch('/remote/next', { cache: 'no-store' }).catch(() => null);
    if (!response?.ok) {
      return;
    }
    const { id, code, argument } = await response.json();
    let answer;
    try {
      answer = { id, value: (await (0, eval)(`(${code})`)(argument)) ?? null };
    } catch (error) {
      answer = { id, error: String(error?.stack ?? error) };
    }
    await fetch('/remote/answer', { method: 'POST', body: JSON.stringify(answer) });
  }
}

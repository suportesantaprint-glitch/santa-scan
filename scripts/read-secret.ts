export async function readSecret(prompt: string): Promise<string> {
  process.stderr.write(prompt);
  if (!process.stdin.isTTY) {
    let value = '';
    for await (const chunk of process.stdin) {
      value += String(chunk);
      if (value.length > 512) throw new Error('Entrada de senha inválida.');
    }
    return value.replace(/[\r\n]+$/, '');
  }
  return new Promise((resolve, reject) => {
    let value = '';
    process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding('utf8');
    const done = () => { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.removeListener('data', input); process.stderr.write('\n'); };
    const input = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\u0003') { done(); reject(new Error('Operação cancelada.')); return; }
        if (char === '\r' || char === '\n') { done(); resolve(value); return; }
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else if (char >= ' ' && value.length < 256) value += char;
      }
    };
    process.stdin.on('data', input);
  });
}

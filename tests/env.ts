/** Sets an environment variable; the returned function puts back what was there, also nothing. */
export function setEnv(name: string, value: string): () => void {
  const before = process.env[name];
  process.env[name] = value;
  return () => {
    // assigning undefined would give the text "undefined"
    if (before === undefined) delete process.env[name];
    else process.env[name] = before;
  };
}

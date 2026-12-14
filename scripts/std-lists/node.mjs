/** Prints Node's globals and what hangs off them as JSON, from the Node that runs the code. */
const skipped = new Set(["length", "name", "prototype", "arguments", "caller", "constructor", "escape", "unescape", "SlowBuffer"]);
const usable = (name) => /^[a-zA-Z$][\w$]*$/.test(name) && !skipped.has(name);

const kindOf = (value, name) => (typeof value !== "function" ? "v" : /^[A-Z]/.test(name) && value.prototype ? "c" : "f");

function namesOf(object) {
  return Object.getOwnPropertyNames(object)
    .filter(usable)
    .sort()
    .flatMap((name) => {
      try {
        return [[kindOf(object[name], name), name]];
      } catch {
        return [];
      }
    });
}

const globals = namesOf(globalThis).filter(([, name]) => name !== "global");
const members = {};
for (const [kind, name] of globals) {
  const value = globalThis[name];
  if (value === globalThis || (kind === "f" && name !== "Symbol") || value === null || !/object|function/.test(typeof value)) continue;
  const found = namesOf(value);
  // `process` and `console` inherit some of theirs; plain objects don't.
  if (found.length > 0) members[name] = found;
}

console.log(JSON.stringify({ source: `Node.js ${process.versions.node}`, globals, members }));

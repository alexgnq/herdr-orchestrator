// GitHub PR urls in terminal text. Agents' TUIs wrap long lines themselves: a url that runs
// to the end of a full-width line continues at the start of the next.
const PR_RE = /https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)/g;
const BOX = /[│┃║╎╏▏▕]/g;

export function prUrls(text) {
  const lines = text.split("\n").map((l) => l.replace(BOX, " ").trimEnd());
  const width = Math.max(0, ...lines.map((l) => l.length));
  const joined = [];
  let acc = "";
  for (const l of lines) {
    acc = acc ? acc + l.trimStart() : l;
    if (!(l.length >= width - 2 && /https?:\/\/\S*$/.test(l))) { joined.push(acc); acc = ""; }
  }
  if (acc) joined.push(acc);
  const found = new Set();
  for (const m of joined.join("\n").matchAll(PR_RE)) found.add(`https://github.com/${m[1]}/${m[2]}/pull/${Number(m[3])}`);
  return [...found];
}

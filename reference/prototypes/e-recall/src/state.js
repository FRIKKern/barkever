const S = { q: "", sel: null, open: false, state: 1, index: "ready", read: D.notes.length, theme: "light" };
const $ = (s, root = document) => root.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const byId = Object.fromEntries(D.notes.map((n) => [n.id, n]));
const nbById = Object.fromEntries(D.notebooks.map((b) => [b.id, b]));
const READ_SO_FAR = 31;
const narrow = () => matchMedia("(max-width: 760px)").matches;

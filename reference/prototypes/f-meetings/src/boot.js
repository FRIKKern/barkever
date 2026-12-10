S.theme = new URLSearchParams(location.search).get("theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
applyState(+(location.hash.match(/s=([1-6])/)?.[1] ?? 1));
addEventListener("hashchange", () => {
  const n = +(location.hash.match(/s=([1-6])/)?.[1] ?? 0);
  if (n && n !== S.state) applyState(n);
});

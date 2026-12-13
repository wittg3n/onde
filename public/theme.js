(() => {
  let theme = "light";
  try {
    theme = localStorage.getItem("onde.theme") || "light";
  } catch {}
  document.documentElement.dataset.preference = theme;
  document.documentElement.classList.toggle(
    "dark",
    theme !== "light" &&
      (theme !== "system" ||
        matchMedia("(prefers-color-scheme: dark)").matches),
  );
})();

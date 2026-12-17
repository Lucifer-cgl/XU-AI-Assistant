(() => {
  const storageKey = "xu-ui-theme";

  function applyTheme(value) {
    document.documentElement.dataset.theme = value === "dark" ? "dark" : "light";
  }

  try {
    applyTheme(window.localStorage.getItem(storageKey));
  } catch {
    applyTheme("light");
  }

  window.addEventListener("storage", (event) => {
    if (event.key === storageKey) applyTheme(event.newValue);
  });
})();

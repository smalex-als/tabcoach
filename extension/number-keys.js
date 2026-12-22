// Extension pages also handle digits without a global Chrome shortcut.
window.addEventListener(
  "keydown",
  (event) => {
    if (!event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.isComposing) return;
    const match = /^Digit([0-9])$/.exec(event.code);
    if (!match) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) {
      void chrome.runtime.sendMessage({ type: "tabcoach:number", digit: Number(match[1]) });
    }
  },
  true,
);

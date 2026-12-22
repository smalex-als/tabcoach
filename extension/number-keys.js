// Extension pages also handle navigation without a global Chrome shortcut.
window.addEventListener(
  "keydown",
  (event) => {
    if (!event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    // On other platforms Ctrl+E is the space picker shortcut.
    const cycle = event.code === "KeyE" && navigator.platform.startsWith("Mac");
    const match = /^Digit([0-9])$/.exec(event.code);
    if (!cycle && (!match || event.shiftKey)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) {
      void chrome.runtime.sendMessage(
        cycle
          ? { type: "tabcoach:cycle-space", step: event.shiftKey ? -1 : 1 }
          : { type: "tabcoach:number", digit: Number(match[1]) },
      );
    }
  },
  true,
);

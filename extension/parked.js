document.getElementById("minimize").addEventListener("click", async () => {
  const { id } = await chrome.windows.getCurrent();
  await chrome.windows.update(id, { state: "minimized" });
});

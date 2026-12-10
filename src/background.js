// Doorway — service worker: keyboard shortcuts -> active meeting tab.
chrome.commands.onCommand.addListener(async (command) => {
  const cmd = { 'make-entrance': 'enter', 'step-out': 'leave' }[command];
  if (!cmd) return;
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || tab.id == null) return;
  chrome.tabs.sendMessage(tab.id, { source: 'doorway', cmd }).catch(() => {});
});

/**
 * background.js
 * MV3 service worker for the Chrome extension packaging of the game.
 * The extension has no popup and no new-tab override — clicking the
 * toolbar icon just opens the same index.html used by the website (see
 * CLAUDE.md: main.js is the one composition root) in its own full tab.
 */
chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: chrome.runtime.getURL('index.html') });
});

/* PRO SECURITY v1.6.6 — first-run onboarding */
const WELCOME_VALID_THEMES = ["gold", "midnight", "cybergreen", "purple", "red", "lightgold", "orange", "silver"];
chrome.storage.local.get(["dashboardTheme"], (stored) => {
  document.documentElement.setAttribute("data-theme", WELCOME_VALID_THEMES.includes(stored.dashboardTheme) ? stored.dashboardTheme : "lightgold");
});

document.getElementById("continueBtn").addEventListener("click", () => {
  window.location.href = chrome.runtime.getURL("dashboard.html");
});

document.getElementById("skipBtn").addEventListener("click", () => {
  window.close();
});

/**
 * Sophomore Internship Finder: publishes this Google Sheet to the website.
 *
 * Copies the "Open Positions" and "Watch List" tabs to the GitHub repository as CSV files.
 * The website (GitHub Pages) reads those files, so the sheet itself never needs to be public.
 *
 * Setup (once): see README.md in the repository, section "Publishing from the Google Sheet".
 */
const FINDER = {
  owner: "jasonmayg",
  repo: "scu-internshipfinder",
  branch: "main",
  tabs: { "Open Positions": "data/positions.csv", "Watch List": "data/watch.csv" }
};

function onOpen() {
  SpreadsheetApp.getUi().createMenu("Internship Finder")
    .addItem("Publish to website now", "publishNow")
    .addItem("Set up automatic publishing", "setup")
    .addToUi();
}

/** Menu item: publish immediately and report the result. */
function publishNow() {
  const changed = publishToGitHub();
  SpreadsheetApp.getUi().alert(changed
    ? "Published. The website shows the new data within about 2 to 10 minutes."
    : "No changes since the last publish. The website is already up to date.");
}

/** Copies each tab to GitHub if it changed. Returns true when anything was updated. */
function publishToGitHub() {
  const token = PropertiesService.getScriptProperties().getProperty("GITHUB_TOKEN");
  if (!token) throw new Error("Missing GITHUB_TOKEN. Add it under Project Settings > Script Properties.");
  const ss = SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty("SHEET_ID"));
  let changed = false;
  for (const [tab, path] of Object.entries(FINDER.tabs)) {
    const sheet = ss.getSheetByName(tab);
    if (!sheet) continue;
    const csv = toCsv_(sheet.getDataRange().getDisplayValues());
    if (putFile_(path, csv, token, "Update " + tab + " from the Google Sheet")) changed = true;
  }
  if (changed) {
    putFile_("data/meta.json", JSON.stringify({ updated: new Date().toISOString() }) + "\n", token, "Record publish time");
  }
  return changed;
}

/** Creates a trigger that publishes every 15 minutes (only commits when something changed). */
function setup() {
  PropertiesService.getScriptProperties().setProperty("SHEET_ID", SpreadsheetApp.getActiveSpreadsheet().getId());
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === "publishToGitHub")
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("publishToGitHub").timeBased().everyMinutes(15).create();
  publishToGitHub();
  try { SpreadsheetApp.getUi().alert("Automatic publishing is on. The sheet is copied to the website every 15 minutes when it changes."); } catch (e) {}
}

function toCsv_(rows) {
  return rows
    .filter(r => r.some(c => String(c).trim() !== ""))
    .map(r => r.map(c => {
      const s = String(c);
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(","))
    .join("\n") + "\n";
}

function putFile_(path, content, token, message) {
  const url = "https://api.github.com/repos/" + FINDER.owner + "/" + FINDER.repo + "/contents/" + path;
  const headers = { Authorization: "Bearer " + token, Accept: "application/vnd.github+json" };
  let sha = null;
  const get = UrlFetchApp.fetch(url + "?ref=" + FINDER.branch, { headers: headers, muteHttpExceptions: true });
  if (get.getResponseCode() === 200) {
    const j = JSON.parse(get.getContentText());
    sha = j.sha;
    const old = Utilities.newBlob(Utilities.base64Decode(String(j.content).replace(/\n/g, ""))).getDataAsString("UTF-8");
    if (old === content) return false;
  }
  const body = { message: message, branch: FINDER.branch, content: Utilities.base64Encode(content, Utilities.Charset.UTF_8) };
  if (sha) body.sha = sha;
  const put = UrlFetchApp.fetch(url, { method: "put", headers: headers, contentType: "application/json", payload: JSON.stringify(body), muteHttpExceptions: true });
  if (put.getResponseCode() >= 300) throw new Error("GitHub refused " + path + ": " + put.getResponseCode() + " " + put.getContentText().slice(0, 300));
  return true;
}

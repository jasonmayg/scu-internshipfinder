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
    .addSeparator()
    .addItem("Check postings now", "checkPostingsNow")
    .addItem("Turn on daily checks", "setupDailyCheck")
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

/* ======================================================================
 * Daily check: is each posting still open on the employer's own job site?
 * Works for job sites with a public data feed (Lockheed Martin, Northrop
 * Grumman, Workday sites such as Houlihan Lokey and Bain Capital,
 * SmartRecruiters such as Lawrence Livermore, Lazard, Greenhouse, Ashby,
 * Susquehanna). Other postings are marked "Check by hand".
 * No extra keys are needed: these feeds are public.
 * ====================================================================== */

const CHECK = { tab: "Open Positions", logTab: "Check Log", maxCloseShare: 0.5, minRowsForGuard: 20 };

function setupDailyCheck() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === "checkPostings")
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("checkPostings").timeBased().everyDays(1).atHour(6).create();
  try { SpreadsheetApp.getUi().alert("Daily checks are on. Every morning around 6 AM, postings that were taken down are marked Closed and the website is updated."); } catch (e) {}
}

function checkPostingsNow() {
  const s = checkPostings();
  SpreadsheetApp.getUi().alert("Check finished.\n\nStill open: " + s.open + "\nClosed and hidden from the website: " + s.closed +
    "\nCould not check automatically: " + s.unknown + "\nNot supported (check by hand): " + s.manual +
    (s.guard ? "\n\nNote: " + s.guard : "") + "\n\nDetails are in the \"" + CHECK.logTab + "\" tab.");
}

function checkPostings() {
  const ss = SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty("SHEET_ID"));
  const sh = ss.getSheetByName(CHECK.tab);
  const values = sh.getDataRange().getDisplayValues();
  const head = values[0].map(h => String(h).trim());
  const col = name => { let i = head.indexOf(name); if (i < 0) { sh.getRange(1, head.length + 1).setValue(name).setFontWeight("bold"); head.push(name); i = head.length - 1; } return i; };
  const cUrl = head.indexOf("Official Application Link"), cCo = head.indexOf("Company"), cTitle = head.indexOf("Position or Program");
  const cStatus = col("Status"), cChecked = col("Last Checked"), cNotes = col("Check Notes");
  const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "America/Los_Angeles", "MMM d, yyyy");

  const jobs = [];
  for (let r = 1; r < values.length; r++) {
    const row = values[r]; const url = String(row[cUrl] || "").trim();
    if (!url || /closed/i.test(row[cStatus] || "")) continue;
    const plan = planCheck_(url);
    jobs.push({ r: r, url: url, plan: plan, co: row[cCo], title: row[cTitle] });
  }
  const todo = jobs.filter(j => j.plan);
  for (let i = 0; i < todo.length; i += 25) {
    const batch = todo.slice(i, i + 25);
    const resps = UrlFetchApp.fetchAll(batch.map(j => Object.assign({ muteHttpExceptions: true, followRedirects: true }, j.plan.req)));
    batch.forEach((j, k) => { const res = resps[k]; j.code = res.getResponseCode(); j.result = j.plan.judge(j.code, res.getContentText()); });
  }
  // A 403 means "taken down" on Workday sites only when the same site answered normally for other postings.
  const hostOpen = {};
  todo.forEach(j => { if (j.result === "open") hostOpen[j.plan.host] = true; });
  todo.forEach(j => { if (j.result === "closed403") j.result = hostOpen[j.plan.host] ? "closed" : "unknown"; });

  const closing = todo.filter(j => j.result === "closed");
  let guard = "";
  if (todo.length >= CHECK.minRowsForGuard && closing.length > todo.length * CHECK.maxCloseShare) {
    guard = closing.length + " of " + todo.length + " postings looked closed at once, which usually means a job site changed or blocked the check. Nothing was closed; please check a few by hand.";
    closing.forEach(j => j.result = "unknown");
  }

  const out = { open: 0, closed: 0, unknown: 0, manual: 0, guard: guard, closedList: [] };
  jobs.forEach(j => {
    const row = j.r + 1;
    if (!j.plan) { out.manual++; sh.getRange(row, cNotes + 1).setValue("Check by hand (no automatic check for this job site)"); return; }
    if (j.result === "open") { out.open++; sh.getRange(row, cChecked + 1).setValue(today); sh.getRange(row, cNotes + 1).setValue("Open on the official site (automatic check)"); }
    else if (j.result === "closed") { out.closed++; out.closedList.push(j.co + ": " + j.title);
      sh.getRange(row, cStatus + 1).setValue("Closed"); sh.getRange(row, cChecked + 1).setValue(today);
      sh.getRange(row, cNotes + 1).setValue("Taken down on the official site (automatic check, " + today + ")"); }
    else { out.unknown++; sh.getRange(row, cNotes + 1).setValue("Could not check automatically on " + today + " (code " + j.code + "); check by hand"); }
  });

  let log = ss.getSheetByName(CHECK.logTab);
  if (!log) { log = ss.insertSheet(CHECK.logTab); log.appendRow(["Date", "Still open", "Closed", "Could not check", "Check by hand", "Closed positions", "Note"]); log.getRange(1, 1, 1, 7).setFontWeight("bold"); }
  log.appendRow([today, out.open, out.closed, out.unknown, out.manual, out.closedList.join("\n"), guard]);

  if (PropertiesService.getScriptProperties().getProperty("GITHUB_TOKEN")) publishToGitHub();
  return out;
}

/** Returns how to check a posting URL, or null when its job site has no public feed. */
function planCheck_(url) {
  let m;
  const host = (url.match(/^https?:\/\/([^\/?#]+)/) || [])[1] || "";
  const json = { Accept: "application/json" };
  const eightfold = { "lockheedmartin.eightfold.ai": "lockheedmartin.com", "jobs.northropgrumman.com": "ngc.com" };
  if (eightfold[host] && (m = url.match(/\/careers\/job\/(\d+)/))) {
    return { host: host, req: { url: "https://" + host + "/api/pcsx/position_details?position_id=" + m[1] + "&domain=" + eightfold[host] + "&hl=en", headers: json },
      judge: (code, body) => { if (code === 404 || /"status":\s*404/.test(body)) return "closed"; if (code === 200 && /"name"\s*:\s*"[^"]/.test(body)) return "open"; return "unknown"; } };
  }
  if (host === "jobs.smartrecruiters.com" && (m = url.match(/smartrecruiters\.com\/([^\/]+)\/(\d+)/))) {
    return { host: host, req: { url: "https://api.smartrecruiters.com/v1/companies/" + m[1] + "/postings/" + m[2], headers: json },
      judge: (code, body) => { if (code === 404) return "closed"; if (code === 200) return /"active"\s*:\s*false/.test(body) ? "closed" : "open"; return "unknown"; } };
  }
  if (/\.myworkdayjobs\.com$/.test(host) && (m = url.match(/myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([^\/]+)\/job\/(.+?)(?:[?#].*)?$/))) {
    const tenant = host.split(".")[0];
    return { host: host, req: { url: "https://" + host + "/wday/cxs/" + tenant + "/" + m[1] + "/job/" + m[2], headers: json },
      judge: (code, body) => { if (code === 404 || code === 410) return "closed"; if (code === 403) return "closed403"; if (code === 200) return /"canApply"\s*:\s*false/.test(body) ? "closed" : (/jobPostingInfo/.test(body) ? "open" : "unknown"); return "unknown"; } };
  }
  if (/\.oraclecloud\.com$/.test(host) && (m = url.match(/\/sites\/([^\/]+)\/job\/(\d+)/))) {
    const siteNumber = { LazardStudentCareers: "CX_1001" }[m[1]];
    if (!siteNumber) return null;
    return { host: host, req: { url: "https://" + host + "/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails?expand=all&onlyData=true&finder=ById;Id=%22" + m[2] + "%22,siteNumber=" + siteNumber, headers: json },
      judge: (code, body) => { if (code !== 200) return "unknown"; return /"items"\s*:\s*\[\s*\]/.test(body) ? "closed" : (/"Title"/.test(body) ? "open" : "unknown"); } };
  }
  if (host === "job-boards.greenhouse.io" && (m = url.match(/greenhouse\.io\/([^\/]+)\/jobs\/(\d+)/))) {
    return { host: host, req: { url: "https://boards-api.greenhouse.io/v1/boards/" + m[1] + "/jobs/" + m[2], headers: json },
      judge: code => code === 200 ? "open" : (code === 404 ? "closed" : "unknown") };
  }
  if (host === "jobs.ashbyhq.com" && (m = url.match(/ashbyhq\.com\/([^\/]+)\/([0-9a-f-]{36})/))) {
    const id = m[2];
    return { host: host, req: { url: "https://api.ashbyhq.com/posting-api/job-board/" + m[1], headers: json },
      judge: (code, body) => code === 200 ? (body.indexOf(id) >= 0 ? "open" : "closed") : "unknown" };
  }
  if (host === "careers.sig.com" && /\/jobs\/\d+/.test(url)) {
    return { host: host, req: { url: url },
      judge: (code, body) => code === 404 || /job you're looking for is now closed/i.test(body) ? "closed" : (code === 200 ? "open" : "unknown") };
  }
  return null;
}

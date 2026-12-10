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
    .addItem("Find new postings now", "findNewPostingsNow")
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

/** UrlFetchApp with up to 3 tries, for brief network errors such as "Address unavailable". */
function fetchRetry_(url, opts) {
  let last;
  for (let i = 0; i < 3; i++) {
    try { const r = UrlFetchApp.fetch(url, opts); if (r.getResponseCode() < 500) return r; last = new Error("HTTP " + r.getResponseCode()); }
    catch (e) { last = e; }
    Utilities.sleep(2000 * (i + 1));
  }
  throw last;
}

function putFile_(path, content, token, message) {
  const url = "https://api.github.com/repos/" + FINDER.owner + "/" + FINDER.repo + "/contents/" + path;
  const headers = { Authorization: "Bearer " + token, Accept: "application/vnd.github+json" };
  let sha = null;
  const get = fetchRetry_(url + "?ref=" + FINDER.branch, { headers: headers, muteHttpExceptions: true });
  if (get.getResponseCode() === 200) {
    const j = JSON.parse(get.getContentText());
    sha = j.sha;
    const old = Utilities.newBlob(Utilities.base64Decode(String(j.content).replace(/\n/g, ""))).getDataAsString("UTF-8");
    if (old === content) return false;
  }
  const body = { message: message, branch: FINDER.branch, content: Utilities.base64Encode(content, Utilities.Charset.UTF_8) };
  if (sha) body.sha = sha;
  const put = fetchRetry_(url, { method: "put", headers: headers, contentType: "application/json", payload: JSON.stringify(body), muteHttpExceptions: true });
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
    .filter(t => ["checkPostings", "dailyFindNewPostings"].indexOf(t.getHandlerFunction()) >= 0)
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("checkPostings").timeBased().everyDays(1).atHour(6).create();
  ScriptApp.newTrigger("dailyFindNewPostings").timeBased().everyDays(1).atHour(7).create();
  try { SpreadsheetApp.getUi().alert("Daily checks are on. Every morning around 6 AM, postings that were taken down are marked Closed, new postings are added, and the website is updated."); } catch (e) {}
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
  const n = values.length - 1;
  const colVals = c => n > 0 ? sh.getRange(2, c + 1, n, 1).getValues() : [];
  const st = colVals(cStatus), ck = colVals(cChecked), nt = colVals(cNotes);
  jobs.forEach(j => {
    const i = j.r - 1;
    if (!j.plan) { out.manual++; nt[i][0] = "Check by hand (no automatic check for this job site)"; return; }
    if (j.result === "open") { out.open++; ck[i][0] = today; nt[i][0] = "Open on the official site (automatic check)"; }
    else if (j.result === "closed") { out.closed++; out.closedList.push(j.co + ": " + j.title);
      st[i][0] = "Closed"; ck[i][0] = today; nt[i][0] = "Taken down on the official site (automatic check, " + today + ")"; }
    else { out.unknown++; nt[i][0] = "Could not check automatically on " + today + " (code " + j.code + "); check by hand"; }
  });
  if (n > 0) { sh.getRange(2, cStatus + 1, n, 1).setValues(st); sh.getRange(2, cChecked + 1, n, 1).setValues(ck); sh.getRange(2, cNotes + 1, n, 1).setValues(nt); }
  SpreadsheetApp.flush();

  const added = [];

  let log = ss.getSheetByName(CHECK.logTab);
  if (!log) { log = ss.insertSheet(CHECK.logTab); log.appendRow(["Date", "Still open", "Closed", "Could not check", "Check by hand", "Closed positions", "Note"]); log.getRange(1, 1, 1, 7).setFontWeight("bold"); }
  if (log.getRange(1, 8).getValue() !== "New positions added") log.getRange(1, 8, 1, 2).setValues([["New positions added", "New position names"]]).setFontWeight("bold");
  log.appendRow([today, out.open, out.closed, out.unknown, out.manual, out.closedList.join("\n"), guard, added.length, added.join("\n")]);

  if (PropertiesService.getScriptProperties().getProperty("GITHUB_TOKEN")) {
    try { publishToGitHub(); } catch (e) { out.guard = (out.guard ? out.guard + " " : "") + "The website could not be updated this time (" + e.message + "); it will update automatically within 15 minutes."; }
  }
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

/* ======================================================================
 * Daily discovery: add new postings that current sophomores can apply to.
 * Sources with public feeds: Lockheed Martin, Northrop Grumman, Lawrence
 * Livermore, Houlihan Lokey, Bain Capital, Lazard. Each source uses fixed
 * rules (for example: no graduate-only, junior-only or senior-only roles).
 * New rows are marked "Added automatically" in the Verification column and
 * listed in the Check Log, so staff can review them and delete any mistake.
 * ====================================================================== */

const DISCOVER = { maxNewPerRun: 80 };
const STATES = { AL:"Alabama",AK:"Alaska",AZ:"Arizona",AR:"Arkansas",CA:"California",CO:"Colorado",CT:"Connecticut",DE:"Delaware",DC:"District of Columbia",FL:"Florida",GA:"Georgia",HI:"Hawaii",ID:"Idaho",IL:"Illinois",IN:"Indiana",IA:"Iowa",KS:"Kansas",KY:"Kentucky",LA:"Louisiana",ME:"Maine",MD:"Maryland",MA:"Massachusetts",MI:"Michigan",MN:"Minnesota",MS:"Mississippi",MO:"Missouri",MT:"Montana",NE:"Nebraska",NV:"Nevada",NH:"New Hampshire",NJ:"New Jersey",NM:"New Mexico",NY:"New York",NC:"North Carolina",ND:"North Dakota",OH:"Ohio",OK:"Oklahoma",OR:"Oregon",PA:"Pennsylvania",RI:"Rhode Island",SC:"South Carolina",SD:"South Dakota",TN:"Tennessee",TX:"Texas",UT:"Utah",VT:"Vermont",VA:"Virginia",WA:"Washington",WV:"West Virginia",WI:"Wisconsin",WY:"Wyoming" };
const BAY_RE = /San Francisco|Berkeley|Oakland|Livermore|Mountain View|Sunnyvale|Palo Alto|Menlo Park|Foster City|San Jose|Santa Clara|Redwood City|San Mateo|Fremont|Cupertino/i;

/** Daily trigger: find new postings, log them, publish. Runs separately from the check so each stays well under Google's 6-minute limit. */
function dailyFindNewPostings() {
  const added = findNewPostings();
  logAdded_(added);
  if (added.length && PropertiesService.getScriptProperties().getProperty("GITHUB_TOKEN")) {
    try { publishToGitHub(); } catch (e) { console.warn("publish: " + e); }
  }
  return added;
}

function logAdded_(added) {
  const ss = SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty("SHEET_ID"));
  let log = ss.getSheetByName(CHECK.logTab);
  if (!log) { log = ss.insertSheet(CHECK.logTab); log.appendRow(["Date", "Still open", "Closed", "Could not check", "Check by hand", "Closed positions", "Note"]); }
  if (log.getRange(1, 8).getValue() !== "New positions added") log.getRange(1, 8, 1, 2).setValues([["New positions added", "New position names"]]).setFontWeight("bold");
  log.appendRow([fmtDate_(new Date()), "", "", "", "", "", "New postings search", added.length, added.join("\n")]);
}

function findNewPostingsNow() {
  const added = dailyFindNewPostings();
  SpreadsheetApp.getUi().alert(added.length ? "Added " + added.length + " new positions:\n\n" + added.slice(0, 25).join("\n") + (added.length > 25 ? "\n…" : "") : "No new positions found.");
}

/** Finds new postings and appends them to Open Positions. Returns "Company: Title" for each one added. */
function findNewPostings() {
  const ss = SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty("SHEET_ID"));
  const sh = ss.getSheetByName(CHECK.tab);
  const values = sh.getDataRange().getDisplayValues();
  const head = values[0].map(h => String(h).trim());
  const known = new Set(values.slice(1).map(r => postingKey_(String(r[head.indexOf("Official Application Link")] || ""))).filter(Boolean));
  const today = new Date();
  const found = [];
  const sources = [discoverLockheed_, discoverNorthrop_, discoverLivermore_, discoverHoulihan_, discoverBainCapital_, discoverLazard_];
  sources.forEach(fn => { if (timeLeft_() < 60000) return; try { fn(known, today).forEach(p => found.push(p)); } catch (e) { console.warn(fn.name + ": " + e); } });
  const add = found.filter(p => !known.has(postingKey_(p.url))).slice(0, DISCOVER.maxNewPerRun);
  if (!add.length) return [];
  const rows = add.map(p => head.map(h => p.cols[h] !== undefined ? p.cols[h] : ""));
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, head.length).setValues(rows);
  return add.map(p => p.cols["Company"] + ": " + p.cols["Position or Program"]);
}

function postingKey_(url) {
  let m;
  if ((m = url.match(/\/careers\/job\/(\d+)/))) return "ef:" + m[1];
  if ((m = url.match(/smartrecruiters\.com\/[^\/]+\/(\d+)/))) return "sr:" + m[1];
  if ((m = url.match(/myworkdayjobs\.com\/.*?_(R?E?Q?_?[A-Z]*\d[\w-]*)$/))) return "wd:" + m[1];
  if ((m = url.match(/oraclecloud\.com\/.*\/job\/(\d+)/))) return "or:" + m[1];
  return url;
}

function fmtDate_(d) { return Utilities.formatDate(d, "America/Los_Angeles", "MMM d, yyyy"); }
function cityState_(s) { // "Owego, NY" or "United States-Virginia-McLean" -> "Owego, New York"
  let m;
  if ((m = s.match(/^United States-([^-]+)-(.+)$/))) return m[2].trim() + ", " + m[1].trim();
  if ((m = s.match(/^(.+?),\s*([A-Z]{2})(,\s*US)?$/))) return m[1].trim() + ", " + (STATES[m[2]] || m[2]);
  return s.trim();
}
function regionOf_(loc) { if (/virtual|remote/i.test(loc)) return "Virtual"; if (BAY_RE.test(loc)) return "San Francisco Bay Area"; if (/California/.test(loc)) return "California (outside the Bay Area)"; return "Other U.S. states"; }
function stateOf_(loc) { const p = loc.split(","); return p.length > 1 ? p[p.length - 1].trim() : ""; }
function stripHtml_(h) { return String(h || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#xa0;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim(); }
function getJson_(url, opts) { const r = UrlFetchApp.fetch(url, Object.assign({ muteHttpExceptions: true, headers: { Accept: "application/json" } }, opts || {})); if (r.getResponseCode() !== 200) return null; try { return JSON.parse(r.getContentText()); } catch (e) { return null; } }
const RUN_START = Date.now();
function timeLeft_() { return 300000 - (Date.now() - RUN_START); } // stop new work after about 5 minutes

/** Builds a sheet row from the essentials; everything else gets sensible defaults. */
function makeRow_(p) {
  const locs = p.locations.filter(Boolean);
  const regions = Array.from(new Set(locs.map(regionOf_)));
  const term = p.term;
  const termNote = term === "Summer 2028" ? "Internship in Summer 2028, the summer after junior year. Firms recruit current sophomores for it now." : "Internship in Summer 2027, the summer after sophomore year.";
  return { url: p.url, cols: {
    "Company": p.company, "Position or Program": p.title, "Internship Timing": term,
    "Timing Note (Class of 2029)": "For Class of 2029 (current sophomores). " + termNote,
    "Program Type": p.ptype, "Major Group": p.majors, "Job Function": p.func || "", "Industry": p.industry, "Specialty": p.specialty || "",
    "Location": locs[0] || "", "All Locations": locs.join("; "), "States": Array.from(new Set(locs.map(stateOf_).filter(Boolean))).join("; "),
    "Regions": regions.join("; "), "Work Arrangement": /virtual|remote/i.test(locs.join(" ")) ? "Virtual" : "On-site",
    "Citizenship Requirement": p.citizenship || "Not stated on posting",
    "Date Posted": p.posted ? fmtDate_(p.posted) : "", "Date Posted Note": p.posted ? "" : "Not shown on posting",
    "Application Deadline": p.deadline || "", "Deadline Details": p.deadlineNote || "",
    "Pay": p.pay || "Not published", "Pay (hourly equivalent, for sorting)": p.payHourly != null ? p.payHourly : "",
    "Who They Hire": p.who || "", "What the Work Is": p.work || "", "Company History for This Role": p.history || "",
    "Verification": "Added automatically from the official job site on " + fmtDate_(new Date()) + "; please review",
    "Official Application Link": p.url, "Last Checked": fmtDate_(new Date()), "Check Notes": "Added automatically (new posting)"
  } };
}

function discoverLockheed_(known) {
  const base = "https://lockheedmartin.eightfold.ai/api/pcsx/";
  const ids = [];
  const pages = [];
  for (let start = 0; start < 300; start += 10) pages.push({ url: base + "search?domain=lockheedmartin.com&query=intern&start=" + start + "&", headers: { Accept: "application/json" }, muteHttpExceptions: true });
  UrlFetchApp.fetchAll(pages).forEach(res => {
    let j = null; try { j = JSON.parse(res.getContentText()); } catch (e) {}
    ((j && j.data && j.data.positions) || []).forEach(p => { if ((p.efcustomTextLevelofexperience || [])[0] === "Co-op/Summer Intern" && !known.has("ef:" + p.id) && ids.indexOf(p.id) < 0) ids.push(p.id); });
  });
  const out = [];
  const reqs = ids.map(id => ({ url: base + "position_details?position_id=" + id + "&domain=lockheedmartin.com&hl=en", headers: { Accept: "application/json" }, muteHttpExceptions: true }));
  for (let i = 0; i < reqs.length; i += 20) {
    UrlFetchApp.fetchAll(reqs.slice(i, i + 20)).forEach(res => {
      if (res.getResponseCode() !== 200) return;
      let d = {}; try { d = (JSON.parse(res.getContentText()) || {}).data || {}; } catch (e) { return; }
      const name = d.name || "", txt = stripHtml_(d.jobDescription), locs = (d.locations || []).map(cityState_);
      const pay = (d.efcustomTextCustpayrange || [])[0] || "";
      const lo = parseFloat(pay.replace(/[$,]/g, ""));
      const yr = (txt.match(/Typically considered an? ([A-Za-z ]+?)(?:[.,]| Pay| Full)/) || [])[1] || "";
      if (!pay || isNaN(lo)) return;
      if (/Calgary|CAN\b|Canada/.test(locs.join(" "))) return;
      if (/Post ?Grad|Graduate|PhD|Master|N4|Spring|Fall/i.test(name)) return;
      if (/Senior|Junior/.test(yr) && !/Sophomore/.test(yr)) return;
      if (lo >= 26.81 && !/California/.test(locs.join(" "))) return;
      const citizen = /U\.?S\.? Citizen/i.test(txt) || ((d.efcustomTextFinalclearancefortherole || [])[0] || "None") !== "None";
      const biz = /Supply Chain|Finance|Financial|Contracts|Non-Technical|Crisis Management|Business/i.test(name);
      out.push(makeRow_({ company: "Lockheed Martin", title: name + " (requisition " + d.displayJobId + ")", url: "https://lockheedmartin.eightfold.ai/careers/job/" + d.id,
        term: "Summer 2027", ptype: "Paid internship, Summer 2027", majors: biz ? "Business" : "Engineering", industry: "Aerospace and Defense",
        specialty: biz ? "Business Operations" : (/Software|Cyber|DevSecOps|IT |Information/i.test(name) ? "Software and Cybersecurity" : "Systems, Hardware and Test Engineering"),
        func: biz ? (/Supply Chain/i.test(name) ? "Operations and Supply Chain" : "Finance and Investment Banking") : (/Software|Cyber|DevSecOps|IT |Information/i.test(name) ? "Software, Data and Cybersecurity" : "Engineering (Systems, Hardware and Test)"),
        locations: locs, posted: d.postedTs ? new Date(d.postedTs * 1000) : null, deadline: "Rolling",
        deadlineNote: "Rolling. Lockheed Martin closes a posting once it has enough applicants, often within days, so apply soon after it appears.",
        pay: pay.replace(" - ", " to ") + " per hour (official posting)", payHourly: lo,
        citizenship: citizen ? "U.S. citizenship required" : "Not stated on posting",
        who: "Students enrolled in a bachelor's degree program who return to school after the internship" + (/Sophomore/.test(yr) ? "; the posting says the role is typically for sophomores." : "; the posting sets no minimum class year.") + (citizen ? " United States citizenship required." : ""),
        work: "Paid internship or co-op (listed by Lockheed Martin as a co-op or summer intern position) on aerospace and defense programs.",
        history: "Lockheed Martin re-posts internships often under new posting numbers and closes them quickly; this one was found by the daily check." }));
    });
  }
  return out;
}

function discoverNorthrop_(known) {
  const base = "https://jobs.northropgrumman.com/api/pcsx/";
  const ids = [];
  for (let start = 0; start < 200; start += 10) {
    const j = getJson_(base + "search?domain=ngc.com&query=" + encodeURIComponent("2027 intern") + "&start=" + start + "&");
    const ps = (j && j.data && j.data.positions) || [];
    if (!ps.length) break;
    ps.forEach(p => { if (/2027/.test(p.name) && /intern/i.test(p.name) && !/Graduate|Spring|Fall|Co-?op|PhD|Master/i.test(p.name) && !known.has("ef:" + p.id)) ids.push(p.id); });
  }
  const out = [];
  ids.forEach(id => {
    const j = getJson_(base + "position_details?position_id=" + id + "&domain=ngc.com&hl=en");
    const d = (j && j.data) || {}; if (!d.name) return;
    const txt = stripHtml_(d.jobDescription);
    const pm = txt.match(/Bachelor.s:?\s*\$\s?([\d.]+)\s*(?:to|-)\s*\$\s?([\d.]+)/i);
    const posted = d.postedTs ? new Date(d.postedTs * 1000) : new Date();
    const dl = new Date(posted.getTime() + 20 * 86400000);
    const biz = /Business|Finance|Contracts|Supply|Strategy|Communications|Human Resources|Skills Development/i.test(d.name);
    out.push(makeRow_({ company: "Northrop Grumman", title: d.name.replace(/\s*-\s*[A-Za-z .]+ [A-Z]{2}$/, ""), url: "https://jobs.northropgrumman.com/careers/job/" + d.id,
      term: "Summer 2027", ptype: "Paid internship, Summer 2027", majors: biz ? "Business" : "Engineering", industry: "Aerospace and Defense",
      specialty: biz ? "Business Operations" : "Systems, Hardware and Test Engineering", func: biz ? "Consulting, Strategy and Business Development" : "Engineering (Systems, Hardware and Test)",
      locations: (d.locations || []).map(cityState_), posted: posted, deadline: fmtDate_(dl),
      deadlineNote: "Estimated " + fmtDate_(dl) + ". Northrop Grumman states the application period is about 20 days from the posting date.",
      pay: pm ? "$" + pm[1] + " to $" + pm[2] + " per hour for undergraduates (official posting)" : "Paid; amount not published", payHourly: pm ? parseFloat(pm[1]) : null,
      citizenship: /citizenship is a pre-requisite|U\.?S\.? Citizenship is required/i.test(txt) ? "U.S. citizenship required" : "Not stated on posting",
      who: "Students enrolled full-time in an undergraduate or graduate degree program who will still be enrolled in fall 2027; no minimum class year is set.",
      work: "Paid 2027 internship at Northrop Grumman. See the posting for the specific duties.",
      history: "Northrop Grumman posts 2027 internships on a rolling basis; most postings close about 20 days after they go up." }));
  });
  return out;
}

function discoverLivermore_(known) {
  const out = [];
  const j = getJson_("https://api.smartrecruiters.com/v1/companies/LLNL/postings?limit=100&q=undergraduate");
  ((j && j.content) || []).forEach(p => {
    if (known.has("sr:" + p.id) || /Spring|Fall|Graduate Intern|Postdoc/i.test(p.name)) return;
    if (!/Undergraduate|Intern/i.test(p.name)) return;
    const biz = /Business|Procurement|Finance|Accounting|Communications|Human Resources/i.test(p.name);
    out.push(makeRow_({ company: "Lawrence Livermore National Laboratory", title: p.name.trim(), url: "https://jobs.smartrecruiters.com/LLNL/" + p.id,
      term: "Summer 2027", ptype: "Research internship", majors: biz ? "Business" : "Engineering", industry: "Research and Government Laboratories",
      specialty: "National Laboratories", func: biz ? "Operations and Supply Chain" : "Research",
      locations: ["Livermore, California"], posted: p.releasedDate ? new Date(p.releasedDate) : null, deadline: "",
      deadlineNote: "Not listed on the posting. Livermore mentors usually finish summer selections in February, so apply by early January.",
      pay: "$23.26 to $31.62 per hour (the laboratory's undergraduate range)", payHourly: 23.26,
      who: "Continuing college or university undergraduates in good standing; see the posting for eligible majors. Age 18 or older.",
      work: "Paid internship at Lawrence Livermore National Laboratory. See the posting for the project area.",
      history: "Lawrence Livermore hosted 553 undergraduate interns in fiscal year 2025 and posts Summer 2027 internships from August through December." }));
  });
  return out;
}

function workdayList_(host, tenant, site, text) {
  const out = [];
  for (let offset = 0; offset < 200; offset += 20) {
    const j = getJson_("https://" + host + "/wday/cxs/" + tenant + "/" + site + "/jobs", { method: "post", contentType: "application/json", payload: JSON.stringify({ appliedFacets: {}, limit: 20, offset: offset, searchText: text }) });
    const ps = (j && j.jobPostings) || [];
    ps.forEach(p => out.push(p));
    if (ps.length < 20) break;
  }
  return out;
}
function workdayDetail_(host, tenant, site, path) {
  const j = getJson_("https://" + host + "/wday/cxs/" + tenant + "/" + site + path);
  return (j && j.jobPostingInfo) || null;
}
function salaryNote_(txt) { const m = stripHtml_(txt).match(/\$\s?([\d,]{5,})(?:\s*(?:-|to)\s*\$?\s?([\d,]{5,}))?/); if (!m) return null; const lo = parseInt(m[1].replace(/,/g, ""), 10); return { text: "$" + m[1] + (m[2] ? " to $" + m[2] : "") + " per year annualized, prorated (official posting)", hourly: Math.round(lo / 2080 * 100) / 100 }; }

function discoverHoulihan_(known) {
  const host = "hl.wd1.myworkdayjobs.com", out = [];
  workdayList_(host, "hl", "Campus", "Class of 2029").forEach(p => {
    const key = "wd:" + (p.externalPath.match(/_([^_\/]+)$/) || [])[1];
    if (!/2029/.test(p.title) || known.has(key)) return;
    const i = workdayDetail_(host, "hl", "Campus", p.externalPath); if (!i) return;
    const sal = salaryNote_(i.jobDescription);
    const locs = [i.location].concat(i.additionalLocations || []).map(s => String(s).replace(/, USA$/, "")).map(cityState_);
    out.push(makeRow_({ company: "Houlihan Lokey", title: i.title, url: "https://" + host + "/en-US/Campus/job/" + p.externalPath.replace(/^\/job\//, ""),
      term: "Summer 2028", ptype: "Paid internship, Summer 2028", majors: "Business", industry: "Investment Banking", specialty: "",
      func: "Finance and Investment Banking", locations: locs, posted: i.startDate ? new Date(i.startDate + "T12:00:00") : null,
      deadline: i.endDate ? fmtDate_(new Date(i.endDate + "T12:00:00")) : "", deadlineNote: i.endDate ? "Official posting" : "Not published on the official posting",
      pay: sal ? sal.text : "Paid; amount not published", payHourly: sal ? sal.hourly : null,
      who: "Students with a graduation date between December 2028 and June 2029 (current sophomores).",
      work: "Summer 2028 financial analyst internship at Houlihan Lokey. See the posting for the group's work.",
      history: "Houlihan Lokey opened its Summer 2028 class in late October 2026 and keeps adding groups." }));
  });
  return out;
}

function discoverBainCapital_(known) {
  const host = "baincapital.wd1.myworkdayjobs.com", out = [];
  workdayList_(host, "baincapital", "External_Public", "2028").forEach(p => {
    const key = "wd:" + (p.externalPath.match(/_([^\/]+)$/) || [])[1];
    if (!/2028/.test(p.title) || !/Summer Analyst/i.test(p.title) || known.has(key)) return;
    const i = workdayDetail_(host, "baincapital", "External_Public", p.externalPath); if (!i) return;
    out.push(makeRow_({ company: "Bain Capital", title: i.title, url: "https://" + host + "/External_Public" + p.externalPath,
      term: "Summer 2028", ptype: "Paid internship, Summer 2028", majors: "Business, All majors", industry: "Investment Management and Trading", specialty: "Private Equity",
      func: "Finance and Investment Banking", locations: [cityState_(String(i.location || "Boston") + (/,/.test(i.location || "") ? "" : ", Massachusetts"))],
      posted: i.startDate ? new Date(i.startDate + "T12:00:00") : null, deadline: "", deadlineNote: "Not published on the official posting",
      pay: "Paid; amount not published", who: "Current sophomores (see the posting for details).",
      work: "Summer 2028 summer analyst program at Bain Capital.", history: "Bain Capital opened its Summer 2028 summer analyst programs in late November 2026." }));
  });
  return out;
}

function discoverLazard_(known) {
  const host = "https://icbpjb.fa.ocs.oraclecloud.com/hcmRestApi/resources/latest/";
  const j = getJson_(host + "recruitingCEJobRequisitions?onlyData=true&expand=requisitionList&finder=findReqs;siteNumber=CX_1001,keyword=2028,limit=50");
  const list = (((j && j.items) || [])[0] || {}).requisitionList || [];
  const out = [];
  list.forEach(x => {
    if (!/2028 Summer Analyst/i.test(x.Title) || known.has("or:" + x.Id)) return;
    out.push(makeRow_({ company: "Lazard", title: x.Title.replace(/ - /, ": "), url: "https://icbpjb.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/LazardStudentCareers/job/" + x.Id,
      term: "Summer 2028", ptype: "Paid internship, Summer 2028", majors: "Business", industry: "Investment Banking", specialty: "",
      func: "Finance and Investment Banking", locations: [String(x.PrimaryLocation || "").replace(/, United States$/, "")],
      posted: x.PostedDate ? new Date(x.PostedDate + "T12:00:00") : null, deadline: "", deadlineNote: "See the official posting; Lazard's other 2028 summer analyst postings close January 15, 2027",
      pay: "Paid; amount not published", who: "Students with an expected bachelor's graduation date of December 2028 or May/June 2029 (current sophomores).",
      work: "Summer 2028 summer analyst internship at Lazard.", history: "Lazard opened its Summer 2028 class on October 23, 2026." }));
  });
  return out;
}

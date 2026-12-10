// Where the website reads its data.
// Current setup: the Google Sheet copies itself into data/*.csv through Apps Script, so sheetId stays empty.
// Option 1: the Google Sheet is shared as "Anyone with the link: Viewer"; only sheetId is needed.
// Option 2: if link sharing is not allowed, use File > Share > Publish to web, choose each tab as
//           "Comma-separated values (.csv)", and paste the two links into positionsCsvUrl and watchCsvUrl.
window.SITE_CONFIG = {
  sheetId: "",  // left empty: the sheet is not public; it publishes itself to data/ (see apps-script/Code.gs)
  positionsTab: "Open Positions",
  watchTab: "Watch List",
  positionsCsvUrl: "",
  watchCsvUrl: ""
};

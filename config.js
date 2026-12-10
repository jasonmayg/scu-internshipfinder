// Where the website reads its data.
// Option 1 (simplest): the Google Sheet is shared as "Anyone with the link: Viewer"; only sheetId is needed.
// Option 2: if link sharing is not allowed, use File > Share > Publish to web, choose each tab as
//           "Comma-separated values (.csv)", and paste the two links into positionsCsvUrl and watchCsvUrl.
window.SITE_CONFIG = {
  sheetId: "196Pr0kfwrwR5KZgXLT1WiY7gKZpEIJya-lJlfYNrmsA",
  positionsTab: "Open Positions",
  watchTab: "Watch List",
  positionsCsvUrl: "",
  watchCsvUrl: ""
};

# SCU Sophomore Internship Finder

Santa Clara University Career Center, Employer Relations. A searchable list of internships open to current sophomores (Class of 2029).

## How the data flows

1. **The Google Sheet is the only place to edit data.** It lives in the Career Center shared drive:
   *Employer Relations Team › Sophomore Internship Finder › SCU Sophomore Internship Database (Google Sheet)*.
2. **The website reads that sheet every time someone opens it.** Changes appear on the next page load. No rebuild is needed.
3. **A daily backup** (GitHub Action "Refresh data snapshot") copies the sheet into `data/positions.csv` and `data/watch.csv`. If Google cannot be reached, the site shows this saved copy and says so in the header.

## Adding or changing a position

Edit the **Open Positions** tab of the Google Sheet:

- Add a new row. Required: **Company**, **Position or Program**, **Official Application Link**.
- Strongly recommended: **Program Type** (for example `Paid internship, Summer 2027`, `Paid internship, Summer 2028`, `Research internship`, `Sophomore program`), **Major Group** (`Business`, `Engineering`, `All majors`, separated by commas), **Location**, **Application Deadline** (a date, or the word `Rolling`), **Pay**, **Who They Hire**, **What the Work Is**.
- Columns left blank are filled with sensible defaults (for example, internship timing is worked out from the program type).
- **To take a position down**, add a column named **Status** and type `Closed` in that row, or delete the row.
- Positions whose deadline has passed are hidden automatically.

The **Watch List** tab works the same way (programs expected to open later).

## Settings

`config.js` holds the Google Sheet ID. The sheet must be shared as **Anyone with the link: Viewer** so the website can read it. Never put student information in the sheet: anyone with the link can read it.

## Files

- `index.html`: the page.
- `loader.js`: reads the sheet (or the saved copy) and turns rows into positions.
- `config.js`: which sheet to read.
- `data/`: the daily saved copy of the sheet.

# SCU Sophomore Internship Finder

Santa Clara University Career Center, Employer Relations. A searchable list of internships open to current sophomores (Class of 2029).

## How the data flows

1. **The Google Sheet is the only place to edit data.** It lives in the Career Center shared drive:
   *Employer Relations Team › Sophomore Internship Finder › SCU Sophomore Internship Database (Google Sheet)*. The sheet stays private to the Career Center.
2. **The sheet publishes itself to this repository.** An Apps Script attached to the sheet (`apps-script/Code.gs`) copies the *Open Positions* and *Watch List* tabs into `data/positions.csv` and `data/watch.csv` every 15 minutes, only when something changed. The menu **Internship Finder › Publish to website now** does it immediately.
3. **The website reads those files.** New data appears on the site about 2 to 10 minutes after a publish.

## Publishing from the Google Sheet (one-time setup)

1. **Create a GitHub token** (signed in as the repository owner): GitHub › Settings › Developer settings › Personal access tokens › *Fine-grained tokens* › *Generate new token*.
   - Repository access: *Only select repositories* › `scu-internshipfinder`.
   - Permissions › Repository permissions › **Contents: Read and write**. Nothing else.
   - Expiration: the longest allowed. Copy the token.
2. **Add the script to the sheet:** open the Google Sheet › *Extensions › Apps Script*. Replace everything in `Code.gs` with the contents of `apps-script/Code.gs` from this repository. Save.
3. **Store the token:** in Apps Script, *Project Settings* (gear icon) › *Script Properties* › *Add script property*: name `GITHUB_TOKEN`, value = the token. Save.
4. **Turn it on:** back in the editor, choose the function `setup` in the toolbar and click *Run*. Approve the permissions it asks for (it needs to read the sheet and connect to GitHub).
5. Reload the sheet: a new **Internship Finder** menu appears.

6. **Daily closed-posting check (optional but recommended):** in the sheet, click **Internship Finder › Turn on daily checks**. Every morning around 6 AM the script asks each employer's job site whether the posting is still up (about 195 of the positions are on job sites that allow this: Lockheed Martin, Northrop Grumman, Workday sites, SmartRecruiters, Lazard, Greenhouse, Ashby, Susquehanna). Taken-down postings get **Status: Closed**, which hides them on the website; results go to the **Check Log** tab. No extra key is needed. **Internship Finder › Check postings now** runs it on demand. If more than half of the postings look closed at once, the script closes nothing and leaves a note, because that usually means a job site changed.

7. **New postings are added automatically** in a second daily run around 7 AM, set up by the same menu item (or **Internship Finder › Find new postings now**). The script searches Lockheed Martin, Northrop Grumman, Lawrence Livermore, Houlihan Lokey, Bain Capital and Lazard for internships that fit fixed rules (Summer 2027 or Class of 2029 roles; no graduate-only, junior-only or senior-only roles; for Lockheed Martin, the entry pay tier outside California) and appends them to *Open Positions* with **Verification: "Added automatically … please review"**. The **Check Log** tab lists what was added each day. Staff should skim new rows weekly and delete any that do not fit.

**Hand-off:** the script runs as the person who did step 4. Before that person leaves, a staff member should repeat steps 1 to 4 with their own accounts (or the token owner should add the staff member to the repository).

## Adding or changing a position

Edit the **Open Positions** tab of the Google Sheet:

- Add a new row. Required: **Company**, **Position or Program**, **Official Application Link**.
- Strongly recommended: **Program Type** (for example `Paid internship, Summer 2027`, `Paid internship, Summer 2028`, `Research internship`, `Sophomore program`), **Major Group** (`Business`, `Engineering`, `All majors`, separated by commas), **Location**, **Application Deadline** (a date, or the word `Rolling`), **Pay**, **Who They Hire**, **What the Work Is**.
- Columns left blank are filled with sensible defaults (for example, internship timing is worked out from the program type).
- **To take a position down**, add a column named **Status** and type `Closed` in that row, or delete the row.
- Positions whose deadline has passed are hidden automatically.

The **Watch List** tab works the same way (programs expected to open later).

## Privacy

Whatever is in the *Open Positions* and *Watch List* tabs becomes public on this website and in this repository. Never put student information in those tabs.

## Files

- `index.html`: the page.
- `loader.js`: reads the sheet (or the saved copy) and turns rows into positions.
- `config.js`: data source settings.
- `data/`: the copy of the sheet that the website reads, written by the Apps Script.
- `apps-script/Code.gs`: the script to paste into the Google Sheet.

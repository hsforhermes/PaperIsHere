# 📄 PaperIsHere - Smart Scholar Renamer

**PaperIsHere** is a minimalist, typography-driven Chrome Extension designed to streamline the workflow of researchers and academics. It acts as an intelligent assistant that automatically extracts metadata from academic papers, bypasses generic PDF viewers, and renames downloaded PDFs into highly readable, database-friendly, and customizable formats.

By leveraging the Crossref API, a Semantic AI Engine (Google Gemini), and advanced DOM interception, PaperIsHere converts chaotic filenames into clean, structured strings.

## ⚠️ Educational & Research Disclaimer (Legal Notice)
**This project is strictly for educational and research purposes.**
* **Not a Hacking Tool:** PaperIsHere does NOT bypass, crack, or circumvent any Digital Rights Management (DRM), paywalls, or security protocols of any publisher.
* **No Hosting or Piracy:** This extension does not host, store, or distribute any copyrighted material. It merely acts as a URL redirector and web-automation tool, saving researchers time by automating clicks and search queries on third-party platforms.
* **User Responsibility:** Any integration with third-party databases (like Sci-Hub or LibGen) is provided solely as a search aggregation feature. The developers of PaperIsHere do not endorse copyright infringement. Users are entirely responsible for ensuring they have the legal right or institutional access to download any material using this tool.

## ✨ Core Features

* **📥 Direct Save where the page can produce the bytes:** the extension fetches the resolved PDF URL in the page's own context — same cookies, same `Referer` — and checks the status and content type *before* a byte is saved. Where it cannot act (paywalled, viewer-only, blocked), it names the site's own PDF button and the reason instead of a bare FAILED.
* **🧠 Deterministic naming with an optional keyword block:** year, first author, document type, folder and extension come from the record (Crossref, Open Library, or the Libgen record on the page). Gemini only chooses the keyword block, and only when you switch it on. Six formats:
  * *Standard:* `2015-BelenzonS-social_context_ownership.pdf`
  * *Academic:* `2015_BelenzonS_social-context-ownership.pdf`
  * *Dated with type:* `20150921_social-context-ownership_article.pdf`
* **🥷 Global PDF Interceptor:** interposes on PDF-link clicks in the capture phase to defeat third-party viewers — and only on pages the page's own metadata says it can act on.
* **🎯 Per-site control:** "This site" in the popup forces the extension on or off for one exact host, the toolbar badge shows `ON`/`OFF`, and a site you silenced never intercepts your clicks.
* **🛡️ Signal-only Paywall Detection:** Restricted Access is detected from the page and suppresses Direct Save and the interceptor; it never claims access it does not have.
* **🧠 Memory Shield:** protects rich article metadata (like abstracts) from being overwritten when a text-sparse PDF viewer page of the same paper loads.
* **🔓 Crossref, Unpaywall and Open Library:** precise metadata, legal open-access locations, and ISBN lookup so a book gets a proper name.
* **📚 Seeded library domains:** Sci-Hub, Libgen, Anna's Archive and Z-Library ship as ordered seed lists, validated by a content marker at most once a day, and your own address always wins.
* **🎨 Bento UI:** one light theme on a warm canvas under white tiles — one accent, a serif for display, mono for data, a keyboard-reachable in-page panel and a 424px popup that fits Chrome's popup cap with nothing collapsed.

## 🛠️ Installation (Developer Mode)
1. Download this repository as a `.zip` file and extract it.
2. Open Google Chrome and go to `chrome://extensions/`.
3. Enable **Developer mode** in the top right corner.
4. Click **Load unpacked** and select the extracted `PaperIsHere` folder.

## ⚙️ Configuration
1. Click the PaperIsHere icon in your Chrome extensions bar.
2. Choose your **Naming format** — it saves the moment you pick it.
3. Optionally, switch on **AI naming**, paste a free key from [Google AI Studio](https://aistudio.google.com/app/apikey) and click **Save settings**. The key is kept only until Chrome closes or the extension updates.
4. Open **All settings** for the library domains and the issue report.

## ⚖️ License
This project is licensed under the MIT License - see the [LICENSE](LICENSE.txt) file for details.
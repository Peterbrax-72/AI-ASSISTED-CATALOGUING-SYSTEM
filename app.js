const $ = (id) => document.getElementById(id);

/* Application state for the record currently under review. */
let current = null; // { book, cls, authority: [] , edited: false }
let editing = false;

/* =========================
   API FUNCTIONS
========================= */

async function fetchJson(url, options) {
    const response = await fetch(url, options);
    let data = null;
    try {
        data = await response.json();
    } catch (_) {
        throw new Error(`Server returned an unreadable response (HTTP ${response.status})`);
    }
    if (!response.ok) {
        throw new Error(data.error || `Request failed (HTTP ${response.status})`);
    }
    return data;
}

const searchBooks = (query) =>
    fetchJson(`/api/search?q=${encodeURIComponent(query)}`, { headers: { Accept: "application/json" } });

const getLCSH = (query) =>
    fetchJson(`/api/lcsh?q=${encodeURIComponent(query)}`, { headers: { Accept: "application/json" } });

const classifyBook = (book) =>
    fetchJson("/api/classify", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(book)
    });


/* =========================
   HELPERS
========================= */

function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
    }[char]));
}

/* "Brianna Wiest" -> "Wiest, Brianna"; names already inverted are kept. */
function invertName(name) {
    const text = String(name || "").trim();
    if (!text || text.includes(",")) return text;
    const parts = text.split(/\s+/);
    if (parts.length < 2) return text;
    const surname = parts.pop();
    return `${surname}, ${parts.join(" ")}`;
}

function firstIsbn(book) {
    const list = Array.isArray(book.isbn) ? book.isbn : [];
    return list.find((i) => String(i).replace(/[^0-9X]/gi, "").length === 13) || list[0] || null;
}

/* Restart a CSS animation on an element that is already visible. */
function replay(el, cls) {
    el.classList.remove(cls);
    void el.offsetWidth; // force reflow so the animation starts again
    el.classList.add(cls);
}

function flash(ids) {
    ids.forEach((id, i) => {
        const el = $(id);
        el.classList.remove("flash");
        void el.offsetWidth;
        el.style.animationDelay = `${i * 90}ms`;
        el.classList.add("flash");
    });
}

const MISSING = (what) => `[${what} not supplied — review]`;


/* =========================
   SOURCE STATUS (compact)
========================= */

const ERROR_LABEL = {
    timeout: "Timed out",
    network: "Network error",
    quota: "Quota reached",
    auth: "Access refused",
    http_error: "HTTP error",
    invalid_response: "Unreadable response"
};

function renderStatus(data) {
    const panel = $("apiStatus");
    const sources = Array.isArray(data.sources) ? data.sources : [];
    const used = sources.filter((s) => s.status !== "skipped");
    if (!used.length && !data.message) {
        panel.innerHTML = "";
        return;
    }

    const failed = used.filter((s) => s.status === "failed");
    const chips = used.map((s, idx) => {
        const cls = s.status === "failed" ? "error" : s.status;
        const why = s.status === "failed"
            ? `${ERROR_LABEL[s.error_kind] || "Failed"}${s.error ? ": " + s.error : ""}`
            : (s.status === "ok" ? `${s.count} record(s)` : "No matching records");
        return `<span class="src-chip ${esc(cls)}" style="--i:${idx}" title="${esc(why)}"><i></i>${esc(s.name)}${s.status === "failed" ? " — " + esc(ERROR_LABEL[s.error_kind] || "failed") : ""}</span>`;
    }).join("");

    const notice = data.message && (failed.length || data.fallback || data.knowledge)
        ? `<div class="fallback-notice${data.all_sources_failed ? " danger" : ""}">${esc(data.message)}</div>` : "";

    panel.innerHTML = `<div class="src-row"><span class="src-label">Sources</span>${chips}</div>${notice}`;
}


/* =========================
   SEARCH RESULTS (compact list)
========================= */

const PAGE_SIZE = 8;

function resultRow(book, index = 0) {
    const item = document.createElement("div");
    item.style.setProperty("--i", index);
    item.className = "match" + (book.synthetic ? " synthetic" : "");

    const authors = Array.isArray(book.author_name) && book.author_name.length
        ? invertName(book.author_name[0]) + (book.author_name.length > 1 ? " et al." : "")
        : "Author unknown";
    const meta = [authors, book.first_publish_year, (book.publisher || [])[0]].filter(Boolean).join(" · ");
    const sourceCount = (book.sources || []).length;
    const sourceText = book.synthetic
        ? "Not a bibliographic record"
        : (book.sources?.[0] || book.source || "") + (sourceCount > 1 ? ` +${sourceCount - 1}` : "");
    const ddc = (book.source_ddcs || [])[0]?.number;

    item.innerHTML = `
        <div class="match-main">
            <h3>${esc(book.title || "Untitled")}</h3>
            <p class="match-meta">${esc(meta)}</p>
            <p class="match-src">${esc(sourceText)}${ddc ? `<span class="ddc-tag">DDC ${esc(ddc)}</span>` : ""}</p>
        </div>
        <button class="primary analyze-btn">Select</button>`;
    item.querySelector(".analyze-btn").addEventListener("click", () => {
        document.querySelectorAll(".match.selected").forEach((el) => el.classList.remove("selected"));
        item.classList.add("selected");
        showCatalog(book);
    });
    return item;
}

function renderMatches(data) {
    const list = $("matchList");
    const books = Array.isArray(data.docs) ? data.docs : [];

    list.innerHTML = "";
    $("matchCount").textContent = data.fallback ? "" : `${books.length} found`;

    if (books.length === 0) {
        list.innerHTML = `<div class="empty">No matching records. Try the full title, the author, or an ISBN.</div>`;
        $("matches").classList.remove("hidden");
        return;
    }

    let shown = 0;
    const more = document.createElement("button");
    more.className = "secondary more-btn";
    const showNext = () => {
        books.slice(shown, shown + PAGE_SIZE).forEach((b, i) => list.insertBefore(resultRow(b, i), more));
        shown = Math.min(books.length, shown + PAGE_SIZE);
        more.textContent = `Show ${books.length - shown} more`;
        more.classList.toggle("hidden", shown >= books.length);
    };
    more.addEventListener("click", showNext);
    list.appendChild(more);
    showNext();

    $("matches").classList.remove("hidden");
}


/* =========================
   CATALOG CARDS (AACR2-style draft; one of each element)
========================= */

function buildCards(book, cls, heading) {
    const authors = Array.isArray(book.author_name) ? book.author_name : [];
    const publisher = (book.publisher || [])[0];
    const pages = book.number_of_pages;
    const isbn = firstIsbn(book);
    const main = authors.length ? invertName(authors[0]) : MISSING("Main entry");
    const responsibility = authors.length ? authors.join(", ") : MISSING("Statement of responsibility");
    const place = (book.publish_places || [])[0];
    const pub = `${place || MISSING("Place")} : ${publisher || MISSING("Publisher")}, ${book.first_publish_year || MISSING("Date")}`;
    const titleLine = book.subtitle && !String(book.title || "").includes(book.subtitle)
        ? `${book.title} : ${book.subtitle}` : (book.title || "Untitled");
    const statement = book.by_statement ? String(book.by_statement).replace(/\.$/, "") : responsibility;
    const edition = book.edition ? `${String(book.edition).replace(/\.$/, "")}. — ` : "";
    const series = (book.series || [])[0] ? ` (${book.series[0]})` : "";
    const call = callNumberInfo(cls);

    return `
        <div class="catalog-section-head">
            <div>
                <span class="eyebrow">DRAFT CATALOGUE RECORD</span>
                <h3>AACR2-style description</h3>
            </div>
            <span class="catalog-standard">[ … ] = not supplied by any source</span>
        </div>
        <div class="catalog-card-grid">
            <article class="catalog-card main-entry-card">
                <div class="card-body">
                    <p class="catalog-entry"><strong class="editable">${esc(main)}</strong></p>
                    <p class="catalog-entry"><span class="editable">${esc(titleLine)} / ${esc(statement)}.</span></p>
                    <p class="catalog-entry"><span class="editable">${esc(edition + pub)}.</span></p>
                    <p class="catalog-entry"><span class="editable">${pages ? esc(pages) + " p." : esc(MISSING("Extent"))}${esc(series)}</span>
                        <span class="editable">${isbn ? " ISBN " + esc(isbn) : ""}</span></p>
                    <p class="catalog-entry catalog-tracing">
                        <span class="editable">1. ${esc(heading || MISSING("Subject heading"))}</span>
                        &nbsp;&nbsp;<span class="editable">I. ${esc(authors[0] ? invertName(authors[0]) : "Title")}</span>
                    </p>
                    <p class="catalog-call"><span class="editable">${esc(call.value || "—")}</span>
                        <small>${esc(call.label)}</small></p>
                </div>
            </article>
        </div>`;
}

function callNumberInfo(cls) {
    if (cls.call_number?.value) {
        return { value: cls.call_number.value, label: `source record · ${cls.call_number.source || "unknown"}` };
    }
    if (cls.suggested_call_number) {
        return { value: cls.suggested_call_number.value, label: "generated suggestion (not a source call number)" };
    }
    return { value: null, label: "" };
}


/* =========================
   CATALOG ANALYSIS
========================= */

function provenanceText(cls, book) {
    const c = cls.classification;
    if (c.provenance === "source_record") {
        return `Source-supplied DDC from ${c.source || book.source || "bibliographic record"} • Review required`;
    }
    if (c.provenance === "inferred") {
        return `Inferred suggestion (${c.confidence} confidence) from title/subject keywords • Review required`;
    }
    return "No classification evidence • Librarian review required";
}

function basisText(cls) {
    const out = [];
    const c = cls.classification;
    if (c.evidence?.length) out.push("Evidence: " + c.evidence.join(", "));
    if (cls.conflict) {
        out.push(`⚠ ${cls.conflict.message} Subject evidence suggests ${cls.conflict.inferred_number} (${cls.conflict.inferred_subject}).`);
    }
    if (cls.alternatives?.length) {
        out.push("Alternatives: " + cls.alternatives.map((a) => `${a.number} ${a.subject}`).join("; "));
    }
    (cls.notes || []).forEach((n) => out.push(n));
    return out.join("\n") || "—";
}

async function showCatalog(book) {
    setEditing(false);
    $("approveStatus").textContent = "";
    $("approveStatus").classList.remove("ok");
    $("result").classList.remove("hidden");
    $("result").classList.add("is-loading");
    replay($("result"), "animate");
    $("catalogCards").classList.remove("no-anim");
    $("resultTitle").textContent = book.title || "Untitled";
    $("resultAuthor").textContent = (book.author_name || []).join(", ") || "Author not supplied";
    ["materialType", "subject", "ddc", "shelf", "callNumber", "basis", "lcsh", "source"].forEach((id) => { $(id).textContent = "…"; });
    $("confidence").textContent = "Analyzing…";
    $("catalogCards").innerHTML = "";
    $("result").scrollIntoView({ behavior: "smooth" });

    let cls;
    try {
        cls = await classifyBook(book);
    } catch (error) {
        console.error("CLASSIFY ERROR:", error);
        $("subject").textContent = "Classification service unavailable";
        $("ddc").textContent = "—";
        $("shelf").textContent = "Librarian review required";
        $("callNumber").textContent = "—";
        $("basis").textContent = error.message;
        $("confidence").textContent = "Classification failed • Manual cataloguing required";
        $("lcsh").textContent = "—";
        $("result").classList.remove("is-loading");
        current = null;
        return;
    }

    $("result").classList.remove("is-loading");
    current = { book, cls, heading: null, headingBasis: null, edited: false };

    // Exactly one value for each of: DDC, LCSH heading, call number.
    const call = callNumberInfo(cls);
    $("materialType").textContent = cls.material_type || "—";
    $("subject").textContent = cls.primary_subject || "General / needs review";
    $("ddc").textContent = cls.classification.number || "—";
    $("shelf").textContent = cls.shelf;
    $("callNumber").innerHTML = call.value ? `${esc(call.value)}<small class="sub">${esc(call.label)}</small>` : "—";
    $("confidence").textContent = provenanceText(cls, book);
    $("confidence").dataset.kind = cls.classification.provenance;
    $("basis").textContent = basisText(cls);
    $("source").textContent = book.sources?.length ? book.sources.join(" + ") : (book.source || "Bibliographic record");

    const first = (cls.lcsh_terms || [])[0] || null;
    $("catalogCards").innerHTML = buildCards(book, cls, first);
    flash(["subject", "ddc", "shelf", "callNumber"]);
    await loadAuthority(cls, book);
}

/* Pick ONE heading: an exact LC authority match if there is one, otherwise the
   top LC suggestion for the first subject term, otherwise the record's own term. */
function pickHeading(terms, results) {
    for (let i = 0; i < terms.length; i++) {
        const exact = (results[i]?.headings || []).find((h) => h.toLowerCase() === terms[i].toLowerCase());
        if (exact) return { heading: exact, basis: "LC authority heading (exact match) — verify" };
    }
    for (let i = 0; i < terms.length; i++) {
        const top = (results[i]?.headings || [])[0];
        if (top) return { heading: top, basis: "LC authority candidate — verify" };
    }
    return null;
}

async function loadAuthority(cls, book) {
    if (book.lcsh_heading) {   // heading entered by the cataloguer: no authority guess needed
        current.heading = book.lcsh_heading;
        current.headingBasis = "Cataloguer-entered heading (local catalogue)";
        $("lcsh").innerHTML = `${esc(book.lcsh_heading)}<small class="sub">${esc(current.headingBasis)}</small>`;
        $("catalogCards").classList.add("no-anim");
        $("catalogCards").innerHTML = buildCards(book, cls, book.lcsh_heading);
        flash(["lcsh"]);
        return;
    }
    const terms = (cls.lcsh_terms || []).slice(0, 3);
    if (!terms.length) {
        $("lcsh").textContent = "No subject candidate — review manually";
        return;
    }

    const results = await Promise.all(terms.map((t) =>
        getLCSH(t.replace(/[—–]/g, " ").trim()).catch((e) => ({ headings: [], error: e.message }))
    ));
    const picked = pickHeading(terms, results)
        || { heading: terms[0], basis: results.every((r) => r.error)
            ? "Record subject term — authority service unavailable, verify" : "Record subject term — no authority match, verify" };

    if (!current || current.book !== book) return; // user selected another record meanwhile
    current.heading = picked.heading;
    current.headingBasis = picked.basis;
    $("lcsh").innerHTML = `${esc(picked.heading)}<small class="sub">${esc(picked.basis)}</small>`;
    $("catalogCards").classList.add("no-anim"); // do not replay the card entrance for the heading update
    $("catalogCards").innerHTML = buildCards(book, cls, picked.heading);
    flash(["lcsh"]);
}


/* =========================
   SEARCH BUTTON
========================= */

async function runSearch(opts = {}) {
    const query = $("query").value.trim();
    if (!query) {
        $("searchStatus").textContent = "Enter a title, author or ISBN.";
        return null;
    }

    $("searchStatus").textContent = "Searching real bibliographic records…";
    $("searchBtn").disabled = true;
    $("searchBtn").textContent = "Searching…";

    let data = null;
    try {
        data = await searchBooks(query);
        renderStatus(data);
        renderMatches(data);

        if (data.all_sources_failed) {
            $("searchStatus").textContent = "Search FAILED — every source returned an error (not an empty result).";
        } else if (data.fallback) {
            $("searchStatus").textContent = "No bibliographic records found — showing a query-based suggestion only.";
        } else {
            $("searchStatus").textContent = `Search complete — ${data.docs.length} records found.`;
        }

        // A scanned ISBN that matches a record exactly is opened straight away.
        if (opts.scanned && !data.fallback) {
            const hit = data.docs.findIndex((b) => (b.isbn || []).some((i) => {
                const c = String(i).replace(/[^0-9X]/gi, "").toUpperCase();
                return (c.length === 13 || c.length === 10) && toIsbn13(c) === opts.scanned;
            }));
            const btn = hit >= 0 ? $("matchList").querySelectorAll(".analyze-btn")[hit] : null;
            if (btn) {
                data.__hit = data.docs[hit];
                btn.click();
            }
        }
    } catch (error) {
        console.error("SEARCH ERROR:", error);
        $("searchStatus").textContent = `Search error: ${error.message}`;
        $("apiStatus").innerHTML = "";
        $("matchList").innerHTML = `
            <div class="match"><div>
                <h3>Unable to retrieve results</h3>
                <p>${esc(error.message)}</p>
            </div></div>`;
        $("matches").classList.remove("hidden");
        data = { error: error.message };
    } finally {
        $("searchBtn").disabled = false;
        $("searchBtn").textContent = "Search";
    }
    return data;
}

$("searchBtn").addEventListener("click", () => runSearch());

$("query").addEventListener("keydown", (event) => {
    if (event.key === "Enter") $("searchBtn").click();
});


/* =========================
   SEARCH / PHOTO TABS
========================= */

const MODE_PANELS = { search: "searchMode", scan: "scanMode", photo: "photoMode" };

document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
        const mode = tab.dataset.mode;
        document.querySelectorAll(".tab").forEach((item) => item.classList.toggle("active", item === tab));
        Object.entries(MODE_PANELS).forEach(([m, id]) => $(id).classList.toggle("hidden", m !== mode));
        if (mode !== "scan") stopCamera();
        if (mode === "scan") setTimeout(() => $("scanInput").focus(), 60);
    });
});

function showTab(mode) {
    const tab = document.querySelector(`.tab[data-mode="${mode}"]`);
    if (tab && !tab.classList.contains("active")) tab.click();
}


/* =========================
   BOOK PHOTO PREVIEW
========================= */

let previewUrl = null;

$("bookPhoto").addEventListener("change", (event) => {
    const file = event.target.files[0];
    if (!file) return;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    $("preview").innerHTML = `<img src="${previewUrl}" alt="Book cover preview">`;
});


/* =========================
   OCR (discovery only; the user corrects the text before searching)
========================= */

function bestOcrQuery(data) {
    const lines = (data.lines || [])
        .map((l) => ({ text: String(l.text || "").replace(/[^\p{L}\p{N}' :,&.-]+/gu, " ").replace(/\s+/g, " ").trim(), conf: l.confidence ?? 0 }))
        .filter((l) => {
            const letters = (l.text.match(/\p{L}/gu) || []).length;
            return l.text.length >= 3 && letters / l.text.length >= 0.6 && l.conf >= 55;
        });
    const picked = lines.slice(0, 4);
    const avg = picked.length ? picked.reduce((a, l) => a + l.conf, 0) / picked.length : 0;
    let query = picked.map((l) => l.text).join(" ");
    if (!query) {
        // Fall back to raw text when line data is missing or confidence was low.
        query = String(data.text || "").split(/\n+/).map((s) => s.trim()).filter((s) => s.length >= 3).slice(0, 4).join(" ");
    }
    return { query, avg };
}

$("photoAnalyzeBtn").addEventListener("click", async () => {
    const file = $("bookPhoto").files[0];
    if (!file) {
        $("ocrStatus").textContent = "Upload a book photo first.";
        return;
    }
    if (typeof Tesseract === "undefined") {
        $("ocrStatus").textContent = "OCR library could not be loaded (check your internet connection). Type the title in the Search tab instead.";
        return;
    }

    $("ocrStatus").textContent = "Reading image…";
    $("photoAnalyzeBtn").disabled = true;

    try {
        const result = await Tesseract.recognize(file, "eng");
        const { query, avg } = bestOcrQuery(result.data || {});

        if (!query) {
            $("ocrStatus").textContent = "No readable text found. Try a clearer, straight-on photo.";
            return;
        }

        $("query").value = query;
        showTab("search");
        const quality = avg && avg < 70 ? " Confidence is low, so check the spelling carefully." : "";
        $("searchStatus").textContent =
            `Text read from the photo is in the box above.${quality} Correct it if needed, then press Search.`;
        $("ocrStatus").textContent = "Text extracted — review it in the Search tab.";
        $("query").focus();
    } catch (error) {
        console.error("OCR ERROR:", error);
        $("ocrStatus").textContent = "OCR failed. Try a clearer image.";
    } finally {
        $("photoAnalyzeBtn").disabled = false;
    }
});


/* =========================
   EDIT / APPROVE
========================= */

function editableNodes() {
    return document.querySelectorAll("#result .result-item strong, #result .editable");
}

function setEditing(on) {
    editing = on;
    editableNodes().forEach((el) => {
        el.contentEditable = on ? "true" : "false";
        el.classList.toggle("is-editing", on);
    });
    $("editBtn").textContent = on ? "Done editing" : "Edit";
}

$("editBtn").addEventListener("click", () => {
    if (!current) {
        $("approveStatus").textContent = "Analyze a record first.";
        return;
    }
    if (editing) current.edited = true;
    setEditing(!editing);
    $("approveStatus").textContent = editing
        ? "Fields are editable. Click “Done editing” when finished."
        : "Edits kept. Approve to export the record.";
});

function downloadJson(name, obj) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildApprovedRecord() {
    const { book, cls } = current;
    const text = (id) => $(id).textContent.trim();
    return {
        approved_at: new Date().toISOString(),
        status: "approved_by_librarian",
        edited_by_librarian: current.edited,
        title: text("resultTitle"),
        author: text("resultAuthor"),
        material_type: text("materialType"),
        primary_subject: text("subject"),
        ddc: text("ddc"),
        ddc_provenance: cls.classification.provenance,
        ddc_source: cls.classification.source,
        lcsh_heading: current.heading,
        lcsh_heading_basis: current.headingBasis,
        shelf: text("shelf"),
        call_number_displayed: text("callNumber"),
        source_call_number: cls.call_number,
        suggested_call_number: cls.suggested_call_number,
        record_sources: book.sources || [book.source],
        isbn: book.isbn || [],
        doi: book.doi || null,
        original_classification: cls.classification,
        conflict_flag: cls.conflict || null
    };
}

function recordFileName(record) {
    const safe = (record.title || "record").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
    return `catalog-${safe || "record"}-${Date.now()}.json`;
}



/* =========================
   LOCAL CATALOGUE: manual records and saving approved ones
========================= */

async function saveLocal(record) {
    const response = await fetch("/api/local", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(record)
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `Save failed (HTTP ${response.status})`);
    return body.record;
}

function openManual() {
    const q = $("query").value.trim();
    const isIsbn = /^[0-9Xx-]{10,17}$/.test(q);
    $("manualForm").reset();
    $("mError").textContent = "";
    if (isIsbn) $("mIsbn").value = q;
    else if (q) $("mTitle").value = q;
    $("manualDialog").classList.remove("hidden");
    setTimeout(() => $("mTitle").focus(), 50);
}

function closeManual() { $("manualDialog").classList.add("hidden"); }

$("manualBtn").addEventListener("click", openManual);
$("mCancel").addEventListener("click", closeManual);
$("manualDialog").addEventListener("click", (e) => { if (e.target === $("manualDialog")) closeManual(); });
document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("manualDialog").classList.contains("hidden")) closeManual();
});

$("manualForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    $("mError").textContent = "";
    $("mSave").disabled = true;
    try {
        const saved = await saveLocal({
            title: $("mTitle").value, subtitle: $("mSubtitle").value, author_name: $("mAuthor").value,
            first_publish_year: $("mYear").value, edition: $("mEdition").value, publish_places: $("mPlace").value,
            publisher: $("mPublisher").value, number_of_pages: $("mPages").value, isbn: $("mIsbn").value,
            subject: $("mSubjects").value, ddc: $("mDdc").value, call_number: $("mCall").value,
            lcsh_heading: $("mLcsh").value, origin: "manual"
        });
        closeManual();
        showTab("search");
        $("query").value = saved.title;
        await runSearch();
        $("matchList").querySelector(".analyze-btn")?.click();
    } catch (error) {
        $("mError").textContent = error.message;
    } finally {
        $("mSave").disabled = false;
    }
});

/* After approving, offer to remember the record so it is found first next time. */
function offerSaveLocal(status, record) {
    const book = current && current.book;
    if (!book || (book.sources || []).includes("Local catalogue") && !current.edited) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "link-btn";
    btn.textContent = "Save to local catalogue";
    btn.title = "Found first in future searches, with the number and heading you approved";
    btn.addEventListener("click", async () => {
        btn.disabled = true;
        const ddc = /^\d{3}(\.\d+)?$/.test(record.ddc) ? record.ddc : "";
        try {
            await saveLocal({
                title: book.title, subtitle: book.subtitle, author_name: book.author_name || [],
                first_publish_year: book.first_publish_year, edition: book.edition,
                publish_places: book.publish_places || [], publisher: book.publisher || [],
                number_of_pages: book.number_of_pages, isbn: (book.isbn || []).slice(0, 4).filter((i) => /^[0-9Xx]{10}$|^[0-9]{13}$/.test(String(i).replace(/-/g, ""))),
                subject: (book.subject || []).slice(0, 10), ddc,
                call_number: record.source_call_number || record.suggested_call_number?.value || "",
                lcsh_heading: record.lcsh_heading || "", origin: "approved"
            });
            btn.replaceWith(document.createTextNode("Saved to the local catalogue."));
        } catch (error) {
            btn.disabled = false;
            btn.textContent = `Could not save (${error.message}) — retry`;
        }
    });
    status.append(" ");
    status.appendChild(btn);
}

/* =========================
   APPROVE: ask first, then confirm with a green tick
========================= */

let pendingRecord = null;
let tickTimer = null;

function openApproveDialog(record) {
    pendingRecord = record;
    $("adText").textContent =
        `“${record.title}” • DDC ${record.ddc || "none"}. Approving marks this record as checked by a librarian. ` +
        "Choose whether to also save it as a JSON file.";
    $("approveDialog").classList.remove("hidden");
    $("adDownload").focus();
}

function closeApproveDialog() {
    $("approveDialog").classList.add("hidden");
    pendingRecord = null;
}

function showTick() {
    const tick = $("tick");
    clearTimeout(tickTimer);
    tick.classList.remove("show");
    void tick.offsetWidth;
    tick.classList.add("show");
    tickTimer = setTimeout(() => tick.classList.remove("show"), 2300);
}

function finishApproval(download) {
    const record = pendingRecord;
    closeApproveDialog();
    if (!record) return;

    try {
        const key = "uca_approved_records";
        const saved = JSON.parse(localStorage.getItem(key) || "[]");
        saved.push(record);
        localStorage.setItem(key, JSON.stringify(saved));
    } catch (_) {
        /* storage may be unavailable; the JSON file is then the only copy */
    }

    const status = $("approveStatus");
    const filename = recordFileName(record);
    status.textContent = "";

    if (download) {
        downloadJson(filename, record);
        status.append("Approved. The record was downloaded as a JSON file.");
    } else {
        status.append("Approved. No file was downloaded. ");
        const again = document.createElement("button");
        again.type = "button";
        again.className = "link-btn";
        again.textContent = "Download JSON now";
        again.addEventListener("click", () => downloadJson(filename, record));
        status.appendChild(again);
    }
    offerSaveLocal(status, record);
    replay(status, "ok");
    showTick();
}

$("approveBtn").addEventListener("click", () => {
    if (!current) {
        $("approveStatus").textContent = "Analyze a record before approving.";
        return;
    }
    if (editing) {
        current.edited = true;
        setEditing(false);
    }
    openApproveDialog(buildApprovedRecord());
});

$("adDownload").addEventListener("click", () => finishApproval(true));
$("adOnly").addEventListener("click", () => finishApproval(false));
$("adCancel").addEventListener("click", closeApproveDialog);
$("approveDialog").addEventListener("click", (event) => {
    if (event.target === $("approveDialog")) closeApproveDialog();
});
document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !$("approveDialog").classList.contains("hidden")) closeApproveDialog();
});


/* =========================
   BARCODE / ISBN SCANNING
========================= */

function isbn10Valid(s) {
    if (!/^\d{9}[\dX]$/.test(s)) return false;
    let total = 0;
    for (let i = 0; i < 10; i++) total += (s[i] === "X" ? 10 : Number(s[i])) * (10 - i);
    return total % 11 === 0;
}

function isbn13Valid(s) {
    if (!/^\d{13}$/.test(s)) return false;
    let total = 0;
    for (let i = 0; i < 13; i++) total += Number(s[i]) * (i % 2 ? 3 : 1);
    return total % 10 === 0;
}

function toIsbn13(s) {
    if (s.length === 13) return s;
    const core = "978" + s.slice(0, 9);
    let total = 0;
    for (let i = 0; i < 12; i++) total += Number(core[i]) * (i % 2 ? 3 : 1);
    return core + ((10 - (total % 10)) % 10);
}

/* Turn whatever a scanner or camera read into a valid ISBN, or explain why not. */
function parseScan(raw) {
    let d = String(raw || "").toUpperCase().replace(/[^0-9X]/g, "");
    if (!d) return { ok: false, reason: "Nothing was read. Scan again." };

    // Book barcodes often carry a 2- or 5-digit price add-on after the 13-digit EAN.
    if (d.length === 15 || d.length === 18) d = d.slice(0, 13);

    if (d.length === 13) {
        if (!/^97[89]/.test(d)) {
            return {
                ok: false,
                reason: d.startsWith("977")
                    ? "That is a magazine/serial barcode (ISSN), not a book ISBN."
                    : "That barcode is not a book ISBN (ISBN barcodes start with 978 or 979). Scan the ISBN barcode."
            };
        }
        if (!isbn13Valid(d)) return { ok: false, reason: "The ISBN check digit failed, so the scan was misread. Scan again." };
        return { ok: true, isbn13: d };
    }
    if (d.length === 10) {
        if (!isbn10Valid(d)) return { ok: false, reason: "The ISBN-10 check digit failed, so it was misread or mistyped. Scan again." };
        return { ok: true, isbn13: toIsbn13(d) };
    }
    return { ok: false, reason: `Read ${d.length} digits, but an ISBN has 10 or 13. Scan again.` };
}

let audioCtx = null;
function beep(ok) {
    try {
        audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = "sine";
        osc.frequency.value = ok ? 1040 : 220;
        gain.gain.value = 0.08;
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start();
        osc.stop(audioCtx.currentTime + (ok ? 0.12 : 0.3));
    } catch (_) { /* sound is optional */ }
}

function setScan(kind, message) {
    const status = $("scanStatus");
    status.textContent = message;
    status.dataset.kind = kind;
    replay(status, "pulse");
    if (kind === "ok" || kind === "bad") {
        const input = $("scanInput");
        input.classList.remove("scan-ok", "scan-bad");
        void input.offsetWidth;
        input.classList.add(kind === "ok" ? "scan-ok" : "scan-bad");
    }
}

/* ---- recent scans ---- */
let scanHistory = [];

function renderScanHistory() {
    const box = $("scanHistory");
    box.innerHTML = "";
    scanHistory.forEach((item) => {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "scan-chip";
        chip.innerHTML = `<b>${esc(item.isbn)}</b>${item.title ? `<span>${esc(item.title)}</span>` : ""}`;
        chip.title = "Scan this ISBN again";
        chip.addEventListener("click", () => handleScan(item.isbn));
        box.appendChild(chip);
    });
}

function rememberScan(isbn, title) {
    scanHistory = scanHistory.filter((x) => x.isbn !== isbn);
    scanHistory.unshift({ isbn, title: title || null });
    scanHistory = scanHistory.slice(0, 6);
    renderScanHistory();
}

/* ---- handling one scan ---- */
let lastScan = { code: "", time: 0 };
let scanBusy = false;

async function handleScan(raw) {
    const parsed = parseScan(raw);
    const now = Date.now();

    if (parsed.ok && parsed.isbn13 === lastScan.code && now - lastScan.time < 2500) return; // same code seen twice in a row
    showTab("scan");

    if (!parsed.ok) {
        setScan("bad", parsed.reason);
        beep(false);
        return;
    }
    if (scanBusy) return;
    scanBusy = true;
    lastScan = { code: parsed.isbn13, time: now };

    beep(true);
    setScan("ok", `ISBN ${parsed.isbn13} scanned — searching…`);
    rememberScan(parsed.isbn13, null);
    $("query").value = parsed.isbn13;

    try {
        const data = await runSearch({ scanned: parsed.isbn13 });
        if (!data || data.error) {
            setScan("bad", "The search could not be completed. Check the connection and scan again.");
        } else if (data.all_sources_failed) {
            setScan("bad", "Every bibliographic source failed, so this ISBN could not be looked up. Check the connection.");
        } else if (data.fallback) {
            setScan("warn", `No record was found for ISBN ${parsed.isbn13}. You can catalogue it manually or try another copy.`);
        } else if (data.__hit) {
            setScan("ok", `Found: ${data.__hit.title} — details are below.`);
            rememberScan(parsed.isbn13, data.__hit.title);
        } else {
            setScan("warn", `No exact ISBN match for ${parsed.isbn13}. The closest records are listed below — check before choosing.`);
        }
    } finally {
        scanBusy = false;
    }
}

/* ---- the scan field (typed, pasted, or a scanner that types into it) ---- */
let scanDebounce = null;

function submitScanField() {
    const value = $("scanInput").value;
    $("scanInput").value = "";
    if (value.trim()) handleScan(value);
    $("scanInput").focus();
}

$("scanInput").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
        event.preventDefault();
        submitScanField();
    }
});
$("scanInput").addEventListener("input", () => {
    clearTimeout(scanDebounce);
    const digits = $("scanInput").value.replace(/[^0-9X]/gi, "");
    // A full ISBN-13 (or with add-on) is searched automatically; ISBN-10 waits for Enter or the button.
    if ([13, 15, 18].includes(digits.length)) scanDebounce = setTimeout(submitScanField, 180);
});
$("scanGo").addEventListener("click", submitScanField);

/* ---- keyboard-wedge scanners work anywhere on the page ----
   A USB/Bluetooth scanner "types" the digits very fast and presses Enter. When no text box
   has focus, fast digits followed by Enter are treated as a scan. */
let wedgeBuffer = "";
let wedgeLast = 0;

document.addEventListener("keydown", (event) => {
    const root = document.documentElement;
    if (root.classList.contains("intro-playing") || !$("approveDialog").classList.contains("hidden")) return;

    const active = document.activeElement;
    const typing = active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable);
    if (typing) return;

    const now = Date.now();
    if (event.key === "Enter") {
        if (wedgeBuffer.length >= 10) {
            event.preventDefault(); // stops Enter from "clicking" whichever button has focus
            const code = wedgeBuffer;
            wedgeBuffer = "";
            handleScan(code);
        } else {
            wedgeBuffer = "";
        }
        return;
    }
    if (/^[0-9xX-]$/.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (now - wedgeLast > 100) wedgeBuffer = ""; // humans are slower than scanners
        wedgeBuffer += event.key;
        wedgeLast = now;
    }
});

/* ---- camera scanning ---- */
let camStream = null;
let camTimer = null;
let zxingLoading = null;
let lastNonIsbnNote = 0;

function setCameraUI(on) {
    $("cameraBox").classList.toggle("hidden", !on);
    $("cameraBtn").textContent = on ? "Stop camera" : "Use camera";
}

function loadZxing() {
    if (window.ZXing) return Promise.resolve();
    if (!zxingLoading) {
        zxingLoading = new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = "/static/vendor/zxing.min.js";
            script.onload = resolve;
            script.onerror = () => { zxingLoading = null; reject(new Error("Could not load the barcode reader.")); };
            document.head.appendChild(script);
        });
    }
    return zxingLoading;
}

function stopCamera() {
    clearInterval(camTimer);
    camTimer = null;
    if (camStream) {
        camStream.getTracks().forEach((t) => t.stop());
        camStream = null;
    }
    const video = $("scanVideo");
    if (video) video.srcObject = null;
    setCameraUI(false);
}

function onCameraCode(text) {
    const parsed = parseScan(text);
    if (parsed.ok) {
        stopCamera();           // one book at a time: stop, show the record, press again for the next
        handleScan(parsed.isbn13);
        return;
    }
    // Ignore misreads quietly, but tell the user when it is clearly a non-book barcode.
    const digits = String(text || "").replace(/\D/g, "");
    if (digits.length >= 12 && Date.now() - lastNonIsbnNote > 2500) {
        lastNonIsbnNote = Date.now();
        setScan("warn", parsed.reason);
    }
}

async function startCamera() {
    if (camStream) return;
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setScan("bad", "The camera needs a secure page. Open the app at http://127.0.0.1:5000 (not a network address), or use a barcode scanner.");
        return;
    }

    setCameraUI(true);
    setScan("info", "Starting the camera…");
    const video = $("scanVideo");

    try {
        let detect = null;
        if ("BarcodeDetector" in window) {
            try {
                const formats = await BarcodeDetector.getSupportedFormats();
                if (formats.includes("ean_13")) {
                    const detector = new BarcodeDetector({ formats: ["ean_13", "ean_8", "upc_a"] });
                    detect = async () => {
                        const codes = await detector.detect(video);
                        return codes.length ? codes[0].rawValue : null;
                    };
                }
            } catch (_) { detect = null; }
        }
        if (!detect) {
            // Fallback decoder (ZXing) for browsers without BarcodeDetector: read frames from a canvas.
            await loadZxing();
            const hints = new Map();
            hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS,
                [ZXing.BarcodeFormat.EAN_13, ZXing.BarcodeFormat.EAN_8, ZXing.BarcodeFormat.UPC_A]);
            hints.set(ZXing.DecodeHintType.TRY_HARDER, true);
            const reader = new ZXing.MultiFormatReader();
            reader.setHints(hints);
            const canvas = document.createElement("canvas");
            detect = async () => {
                if (!video.videoWidth) return null;
                canvas.width = video.videoWidth;
                canvas.height = video.videoHeight;
                canvas.getContext("2d", { willReadFrequently: true }).drawImage(video, 0, 0);
                try {
                    const bitmap = new ZXing.BinaryBitmap(new ZXing.HybridBinarizer(new ZXing.HTMLCanvasElementLuminanceSource(canvas)));
                    return reader.decode(bitmap).getText();
                } catch (_) { return null; } // no barcode in this frame
            };
        }

        camStream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } }
        });
        video.srcObject = camStream;
        await video.play();
        let working = false;
        camTimer = setInterval(async () => {
            if (working) return;
            working = true;
            try {
                const text = await detect();
                if (text && camStream) onCameraCode(text);
            } catch (_) { /* frame not ready */ } finally { working = false; }
        }, 250);
        setScan("info", "Camera ready — hold the barcode inside the frame.");
    } catch (error) {
        console.error("CAMERA ERROR:", error);
        stopCamera();
        const name = error && error.name;
        const message = name === "NotAllowedError" ? "Camera permission was denied. Allow the camera for this page and try again."
            : name === "NotFoundError" ? "No camera was found on this device."
            : name === "NotReadableError" ? "The camera is in use by another program."
            : "The camera could not be started. You can still use a barcode scanner or type the ISBN.";
        setScan("bad", message);
    }
}

$("cameraBtn").addEventListener("click", () => (camStream ? stopCamera() : startCamera()));
window.addEventListener("pagehide", stopCamera);


/* =========================
   FIRST-RUN INTRO: a book whose pages turn, then the interface opens
========================= */

const INTRO_MS = 4600;
let introTimer = null;

function endIntro() {
    const el = $("intro");
    const root = document.documentElement;
    clearTimeout(introTimer);
    if (!root.classList.contains("intro-playing")) return;
    el.classList.add("leaving");
    setTimeout(() => {
        root.classList.remove("intro-pending", "intro-playing");
        el.classList.remove("run", "leaving");
    }, 700);
}

function startIntro() {
    const root = document.documentElement;
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // Plays on every load or refresh; skipped only for people who asked for reduced motion.
    if (reduce) {
        root.classList.remove("intro-pending");
        return;
    }

    const el = $("intro");
    root.classList.add("intro-playing");
    el.classList.remove("run", "leaving");
    void el.offsetWidth;
    el.classList.add("run");
    clearTimeout(introTimer);
    introTimer = setTimeout(endIntro, INTRO_MS);
}

$("intro").addEventListener("click", endIntro);
document.addEventListener("keydown", (event) => {
    if ((event.key === "Escape" || event.key === "Enter") && document.documentElement.classList.contains("intro-playing")) {
        endIntro();
    }
});

startIntro();

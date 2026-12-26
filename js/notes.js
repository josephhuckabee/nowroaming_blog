import { escapeHtml, supabase } from "./supabase-client.js";
import { matches } from "./search.js";

const grid = document.querySelector("[data-notes]");
const controls = document.querySelectorAll("[data-kind]");
const search = document.querySelector("[data-note-search]");
let kind = "";

async function loadNotes() {
  let query = supabase?.from("field_notes").select("*").eq("is_public", true).order("created_at", { ascending: false });
  if (grid.dataset.limit) query = query?.limit(Number(grid.dataset.limit));
  const { data, error } = await query || {};
  if (error || !data) {
    grid.textContent = "Field notes are temporarily unavailable.";
    return;
  }
  function render() {
    const notes = data.filter(note => (!kind || note.kind === kind)
      && matches(search?.value || "", [note.title, note.city, note.kind, note.body]));
    grid.innerHTML = notes.map(note => `
      <article class="field-note" data-type="${escapeHtml(note.kind)}">
        <span class="number">${escapeHtml(note.kind)}${note.city ? " · " + escapeHtml(note.city) : ""}</span>
        <h3>${escapeHtml(note.title)}</h3>
        <p>${escapeHtml(note.body)}</p>
      </article>`).join("") || "<p>No notes found.</p>";
  }
  controls.forEach(button => button.addEventListener("click", () => {
    kind = button.dataset.kind;
    controls.forEach(item => item.setAttribute("aria-pressed", String(item === button)));
    render();
  }));
  search?.addEventListener("input", render);
  render();
}
loadNotes();

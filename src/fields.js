// Aufbau des Datenaufnahmebogens. Wird vom Worker (Prüfung, PDF, E-Mail-Text)
// und von der Oberfläche (als JSON eingebettet) gemeinsam genutzt.
// Feld-IDs nie umbenennen: gespeicherte Bögen verweisen darauf.

export const TEXT = "text";

export const HEAD_FIELDS = [
  ["firma", "Firma (Name)"],
  ["verantw", "Verantwortliche/r"],
  ["datum", "Datum der Aufnahme"],
  ["zeit", "Uhrzeit"],
];

export const SECTIONS = [
  {
    title: "Allgemeine Angaben",
    kind: TEXT,
    fields: [
      ["mitarbeiter", "Anzahl Mitarbeiter / Azubis"],
      ["ws", "Anzahl Workstations / Thinclients"],
      ["notebooks", "Anzahl Notebooks"],
    ],
  },
  {
    title: "Lage und Gebäude",
    kind: TEXT,
    fields: [
      ["lage", "Lage des Gebäudes"],
      ["gebiet", "Wohn-, Gewerbegebiet / Umfriedung / Grundstücksgröße"],
      ["video", "Videoüberwachung / Schild"],
      ["baujahr", "Baujahr des Gebäudes"],
      ["geschosse", "Anzahl der Geschosse"],
      ["qm", "Büro-Quadratmeter"],
      ["gebaeudeart", "Wohn- / Geschäftsgebäude"],
      ["empfang", "Empfang"],
      ["aufteilung", "Aufteilung der Geschäftsräume / Arbeitsplätze"],
    ],
  },
  {
    title: "Keller und Außenbereich",
    kind: TEXT,
    fields: [
      ["keller", "Keller: Nutzung"],
      ["lichtschacht", "Lichtschächte (wie gesichert)"],
      ["ladesaeule", "E-Ladesäule"],
    ],
  },
  {
    title: "Türen und Fenster",
    kind: TEXT,
    fields: [
      ["tueren", "Eingangstüren: Sicherung / Schlösser, Rahmen, Verglasung"],
      ["fenster", "Fenster: Verglasung / Rahmen"],
    ],
  },
  {
    title: "Alarm- und Brandschutz",
    kind: TEXT,
    fields: [
      ["alarm", "Alarmanlage (aufgeschaltet)"],
      ["rauchmelder", "Rauchmelder (Anzahl & Lage)"],
      ["feuerloescher", "Feuerlöscher (Anzahl & Lage)"],
    ],
  },
  {
    title: "Aufbewahrung und Technik",
    kind: TEXT,
    fields: [
      ["schraenke", "Schränke (abschließbar)"],
      ["tresor", "Datentresor"],
      ["serverraum", "Serverraum"],
      ["tel", "Telefonie"],
      ["isp", "Internet-Provider"],
      ["router", "Router / Firewall"],
    ],
  },
];

export const NOTICE =
  "Diese Ausarbeitung bezieht sich ausschließlich auf die von dem Verantwortlichen getätigten Aussagen!";
export const FOOTER = "© by FK-Datenschutz  ·  www.fk-datenschutz.de  ·  Tel: 040/943 63 764";

// Alle erlaubten Schlüssel mit Höchstlänge
export const ALLOWED_KEYS = (() => {
  const m = new Map();
  for (const [id] of HEAD_FIELDS) m.set(id, 200);
  for (const s of SECTIONS) {
    for (const [id] of s.fields) m.set(id, 2000);
  }
  m.set("anm", 5000);
  return m;
})();

export const MAIN_FIELD_COUNT = SECTIONS.reduce((n, s) => n + s.fields.length, 0);

// Prüft und bereinigt gespeicherte Formulardaten (unbekannte Schlüssel werden verworfen).
export function cleanData(input) {
  const out = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  for (const [key, max] of ALLOWED_KEYS) {
    const v = input[key];
    if (typeof v !== "string") continue;
    const s = v.slice(0, max);
    if (!s.trim()) continue;
    out[key] = s;
  }
  return out;
}

export function progress(data) {
  let done = 0;
  for (const s of SECTIONS) for (const [id] of s.fields) if (data[id]) done++;
  return Math.round((done / MAIN_FIELD_COUNT) * 100);
}

export function formatDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso || "";
}

// Klartextfassung für den E-Mail-Text
export function plainText(data) {
  const L = ["DATENAUFNAHME DES STANDORTS", ""];
  for (const [id, label] of HEAD_FIELDS) L.push(`${label}: ${(id === "datum" ? formatDate(data[id]) : data[id]) || "–"}`);
  for (const s of SECTIONS) {
    L.push("", `== ${s.title} ==`);
    for (const [id, label] of s.fields) L.push(`${label}: ${data[id] || "–"}`);
  }
  if (data.anm) L.push("", "== Sonstige Anmerkungen ==", data.anm);
  L.push("", NOTICE);
  return L.join("\n");
}

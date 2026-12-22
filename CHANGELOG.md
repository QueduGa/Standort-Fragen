# Changelog

## 1.0.1 – 2026-12-22

PR: https://github.com/QueduGa/Standort-Fragen/pull/1

### Behoben
- `package-lock.json` neu erzeugt: Sie passte nicht zur `package.json` (drei Paketversionen falsch), dadurch brach
  `npm ci` im Cloudflare-Build ab.

## 1.0.0 – 2026-12-22

### Neu
- Webformular zum Datenaufnahmebogen „Datenaufnahme des Standorts“ mit allen Fragen der Word-Vorlage,
  gegliedert in Allgemeine Angaben, Lage und Gebäude, Keller und Außenbereich, Türen und Fenster,
  Alarm- und Brandschutz sowie Aufbewahrung und Technik. Alle Antworten als Freitext.
- Verwaltung mit Anmeldung, Ausfüll-Link je Bogen, automatische Zwischenspeicherung, PDF-Export,
  E-Mail-Versand mit PDF-Anhang und „Abschließen & senden“ (übernommen von IT-Fragen 1.0.1).

### Infrastruktur
- Eigener Worker `standort-fragen` mit Route `fk-d.app/standort-fragen*`, D1-Datenbank `standort-fragen`
  (ID `9d2f3f3d-3558-422c-8eb8-bfdc2c8e1e23`, Region Westeuropa), Absender `standort-fragen@fk-d.app`,
  Benachrichtigung an `anfrage@fk-datenschutz.de`.

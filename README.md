# Standort-Fragen – Datenaufnahme des Standorts

Webformular für den Datenaufnahmebogen „Datenaufnahme des Standorts“ (FK-Datenschutz) als eigener
Cloudflare Worker mit D1-Datenbank. Erreichbar unter **https://fk-d.app/standort-fragen**.
Aufgebaut wie [IT-Fragen](https://github.com/QueduGa/IT-Fragen).

## Funktionen

- **Verwaltung** (mit Anmeldung): Bögen je Firma anlegen, Übersicht mit Status und Fortschritt, Suche,
  Bögen selbst ausfüllen oder ergänzen, löschen. Benutzer anlegen und deaktivieren, eigenes Passwort ändern.
- **Ausfüll-Link für die Firma**: Jeder Bogen hat einen geheimen Link (`/standort-fragen/b/<token>`), über den der
  Verantwortliche der Firma den Bogen ohne Konto ausfüllt. Der Link lässt sich deaktivieren oder neu erzeugen.
- **Freitext**: Jede Frage wird als Freitext beantwortet (bis 2.000 Zeichen, mehrzeilig, das Feld wächst mit).
  Kopf: Firma, Verantwortliche/r, Datum und Uhrzeit der Aufnahme.
- **Zwischenstand**: wird 2,5 Sekunden nach jeder Eingabe automatisch gespeichert, zusätzlich per Button.
  Klappt das Speichern nicht, bleibt ein Entwurf im Browser. Gleichzeitiges Bearbeiten wird erkannt.
- **PDF-Export**: Der Worker erzeugt das PDF selbst (A4, Tabelle je Abschnitt, Hinweis und Fußzeile wie im Original).
- **E-Mail-Versand mit PDF-Anhang** über Cloudflare Email Service:
  - In der Verwaltung an beliebige Empfänger (bis 5), mit eigenem Betreff und Text.
  - Über den Ausfüll-Link mit **„Abschließen & senden“**: Der Bogen wird gesperrt, die Benachrichtigung geht an
    `MAIL_TO` (anfrage@fk-datenschutz.de) und an die beim Bogen hinterlegte Adresse; auf Wunsch eine Kopie an die Firma.
  - Begrenzung: höchstens 30 E-Mails pro Stunde insgesamt und 3 pro Stunde je Ausfüll-Link.

Die Abschnitte gliedern die Fragen der Vorlage: Allgemeine Angaben, Lage und Gebäude, Keller und Außenbereich,
Türen und Fenster, Alarm- und Brandschutz, Aufbewahrung und Technik.

## Sicherheit

- PBKDF2-Passwörter, Sperre nach 5 Fehlversuchen je Konto und 10 je IP-Adresse (15 Minuten).
- Keine Selbstregistrierung: Die Einrichtungsseite funktioniert nur, solange es noch keinen Benutzer gibt.
- Ausfüll-Links sind 256 Bit zufällig. Eingaben werden serverseitig gegen die bekannten Felder geprüft.
- Content-Security-Policy mit Nonce, HSTS, kein Einbetten in fremde Seiten, `noindex`, CSRF-Schutz.

## Einrichtung

1. **D1-Datenbank** `standort-fragen` (ID in `wrangler.jsonc`, Region Westeuropa) ist angelegt.
   Die Tabellen erstellt der Worker beim ersten Aufruf selbst.
2. **E-Mail-Versand**: Absender `standort-fragen@fk-d.app` auf der bei Cloudflare Email Service eingerichteten
   Domain `fk-d.app`. Empfänger bei Abschluss: `MAIL_TO` in `wrangler.jsonc`.
3. **Deployment** über die Cloudflare-Git-Anbindung im Konto mit `fk-d.app` (Worker `standort-fragen`,
   Build-Befehl leer, Deploy-Befehl `npx wrangler deploy`). Jeder Merge auf `main` deployt automatisch.
4. **https://fk-d.app/standort-fragen** öffnen und beim ersten Aufruf das Administrator-Konto anlegen.

## Lokale Entwicklung

```bash
npm install
npx wrangler dev
# → http://localhost:8787/standort-fragen/
```

Lokal wird der E-Mail-Versand simuliert (Ausgabe unter `.wrangler/tmp/email/`).

## Aufbau

- `src/index.js`: Worker mit Routing, Auth, REST-API unter `/standort-fragen/api/*`, E-Mail-Versand
- `src/fields.js`: Aufbau des Bogens (Abschnitte, Felder, Hinweistext), gemeinsam für Oberfläche, PDF und E-Mail
- `src/pdf.js`: PDF-Erzeugung ohne Abhängigkeiten
- `src/schema.js`: Datenbankschema und Migrationen
- `src/app.html`: Oberfläche ohne externe Abhängigkeiten

Felder ergänzen: in `src/fields.js` eintragen. Bestehende Feld-IDs nie umbenennen.

## Änderungen

Alle Änderungen stehen in [CHANGELOG.md](CHANGELOG.md).

# Arbeitsregeln für dieses Repository

- Jede Änderung kommt in einen eigenen Branch mit Pull Request gegen `main`. Danach den vollständigen
  GitHub-Link zum PR angeben.
- Jede Änderung wird in `CHANGELOG.md` eingetragen, im selben PR: neue Version oben, mit Datum, PR-Link und
  passender Kategorie (Neu, Geändert, Behoben, Sicherheit, Infrastruktur). Auch Änderungen außerhalb des Codes
  (Cloudflare, DNS, Secrets) gehören dorthin.
- Die Version in `package.json` wird passend zum Changelog erhöht: neue Funktion → Minor, Fehlerbehebung → Patch.
- Schemaänderungen nur als neue Migration in `src/schema.js` (`MIGRATIONS` hinten anhängen), nie bestehende ändern.
- Vor dem PR lokal mit `npx wrangler dev` testen.
- Sprache der Oberfläche, der Commits und der Doku: Deutsch.

# Haushaltsbuch – Einrichtung (ca. 20–30 Minuten, einmalig)

Die App besteht nur aus Dateien. Du veröffentlichst sie kostenlos über **GitHub Pages**
und verbindest sie mit **deinem Google Drive**. Deine Buchungen liegen danach in der Datei
`Finanzen-Daten.json` in deinem Drive. Auf GitHub landet **keine** Buchung, nur der App-Code.

---

## Teil 1: App auf GitHub Pages veröffentlichen

1. Konto auf <https://github.com> anlegen (kostenlos) und anmelden.
2. Oben rechts **+ → New repository**.
   - Name: z. B. `finanzen`
   - **Public** auswählen (Pages ist für private Repositories kostenpflichtig)
   - **Create repository**
3. Auf der Repository-Seite **uploading an existing file** anklicken.
4. Alle Dateien **aus dem Ordner `finanzen-app`** hineinziehen:
   `index.html`, `app.js`, `style.css`, `sw.js`, `manifest.webmanifest` und die Ordner `icons` und `fonts`.
   (`ANLEITUNG.md` ist optional.) Danach **Commit changes**.
   Wichtig: Die Dateien müssen direkt im Hauptverzeichnis des Repositories liegen, nicht in einem Unterordner.
5. **Settings → Pages**. Bei „Branch“ **main** und **/ (root)** wählen, **Save**.
6. Nach ca. 1–2 Minuten steht oben die Adresse, z. B. `https://DEINNAME.github.io/finanzen/`.
   Merke dir den Teil `https://DEINNAME.github.io` (ohne `/finanzen/`), du brauchst ihn gleich.

## Teil 2: Google-Anbindung (Client-ID erstellen)

1. Öffne <https://console.cloud.google.com> und melde dich mit deinem Google-Konto an.
2. Oben links beim Projektnamen **Neues Projekt** → Name `Finanzen` → **Erstellen**. Danach das Projekt auswählen.
3. **Google Drive API aktivieren:** Menü → *APIs und Dienste* → *Bibliothek* → „Google Drive API“ suchen → **Aktivieren**.
4. **Zustimmungsbildschirm** (Menü → *APIs und Dienste* → *OAuth-Zustimmungsbildschirm*, ggf. „Google Auth Platform“):
   - Nutzertyp **Extern**, App-Name `Finanzen`, deine E-Mail als Support- und Kontakt-E-Mail.
   - Bereiche (Scopes) kannst du leer lassen.
   - Unter **Zielgruppe / Testnutzer** deine eigene Gmail-Adresse als **Testnutzer** hinzufügen.
5. **Client-ID anlegen:** *APIs und Dienste* → *Anmeldedaten* → **Anmeldedaten erstellen → OAuth-Client-ID**.
   - Anwendungstyp: **Webanwendung**
   - Unter **Autorisierte JavaScript-Quellen** → *URI hinzufügen*: `https://DEINNAME.github.io`
     (ohne `/finanzen` und ohne Schrägstrich am Ende)
   - Weiterleitungs-URIs bleiben leer.
   - **Erstellen**, dann die **Client-ID** kopieren. Sie endet auf `.apps.googleusercontent.com`.
     (Das Client-Secret brauchst du nicht.)

## Teil 3: App verbinden

1. Öffne deine GitHub-Pages-Adresse am PC.
2. **Einstellungen → Google Drive Synchronisation:** Client-ID einfügen, **Client-ID speichern**, dann **Mit Google verbinden**.
3. Im Google-Fenster dein Konto wählen. Weil die App im Testmodus ist, kommt „Google hat diese App nicht überprüft“.
   Auf **Weiter** bzw. *Erweitert → Weiter zu Finanzen* klicken und den Zugriff erlauben
   (nur auf Dateien, die die App selbst erstellt).
4. Oben rechts erscheint **Alles abgeglichen** mit grünem Punkt. In deinem Drive liegt jetzt der Ordner `Haushaltsbuch` mit der Datei `Finanzen-Daten.json`.

**Auf dem Handy:** Adresse in Chrome öffnen → Einstellungen → dieselbe Client-ID eintragen → **Mit Google verbinden**.
Die Buchungen vom PC werden geladen.

## Teil 4: Als App installieren

- **PC (Chrome/Edge):** In der Adresszeile auf das Installieren-Symbol (⊕) klicken → *Installieren*.
- **Android (Chrome):** Menü ⋮ → *App installieren* bzw. *Zum Startbildschirm hinzufügen*.

---

## Daten aus der alten Gemini-Version übernehmen

In der alten App unter *Einstellungen → JSON speichern* eine Sicherung erstellen. In dieser App unter
*Einstellungen → JSON laden* auswählen. Buchungen, Kategorien, Zahlungsarten und Vorlagen werden übernommen
(zusätzliche Kategorien einer Buchung werden zu Tags). Mehrfaches Laden erzeugt keine Dopplungen.

## Gut zu wissen

- **Offline:** Die App funktioniert ohne Internet. Änderungen werden gespeichert und beim nächsten Online-Gang
  automatisch abgeglichen. Das Feld oben rechts zeigt den Stand.
- **Zusammenführen:** Jede Buchung hat eine eigene ID. Neue Buchungen von PC und Handy bleiben beide erhalten.
  Ändern beide Geräte dieselbe Buchung, gilt die jüngere Änderung.
- **Neu anmelden:** Der Google-Zugriff läuft nach ca. 1 Stunde ab und wird beim Öffnen still erneuert. Zeigt das Feld
  **Bitte anmelden**, einmal darauf tippen.
- **Alle 7 Tage neu bestätigen?** Im Testmodus kann Google die Zustimmung nach einer Woche verfallen lassen.
  Abhilfe: Im Zustimmungsbildschirm **App veröffentlichen** („In Produktion“). Da nur der unkritische
  Bereich `drive.file` genutzt wird, ist keine Prüfung durch Google nötig, du siehst nur weiter die Warnseite.
- **Backup:** Die Datei `Finanzen-Daten.json` im Drive kannst du jederzeit kopieren. Unter *Einstellungen → Export*
  gibt es außerdem einen CSV-Export für Excel.
- **App-Update:** Neue Dateien auf GitHub hochladen. In `sw.js` die Zahl bei `finanzen-v5` erhöhen, damit Geräte die
  neue Version laden.
- **Datei im Drive umbenennen oder verschieben** ist okay. Löschst du sie, legt die App beim nächsten Abgleich aus den
  lokalen Daten eine neue an.

---

## Neu in Version 2 (Apple-Design)

- **Neues Design** im Apple-Stil mit Seitenleiste am PC und Tab-Leiste am Handy. Weniger Wichtiges (Regelmäßig, Kategorien, Einstellungen) liegt am Handy unter „Mehr".
- **Budgets:** eigener Tab mit Gesamtbudget, Prognose und Farbstufen (bis 75 % grün, bis 90 % gelb, bis 100 % rot, darüber violett). „Bearbeiten" setzt alle Limits auf einmal. Den Rest eines Monats kannst du einzeln oder für alle Kategorien in den nächsten Monat übertragen, jederzeit rückgängig.
- **Sparziele:** Zielbetrag, optionales Datum, Einzahlen und Entnehmen, Fortschrittsring und Verlaufsdiagramm (Ist gegen Soll).
- **Konten:** Anfangsbestand eintragen (Kategorien und Konten), dann zeigt die Übersicht Kontostände. Umbuchungen zwischen Konten legst du beim Buchen als dritte Art „Umbuchung" an.
- **Vorschläge:** Tippst du eine bekannte Notiz, füllt die App Kategorie, Konto, Tags und Betrag der letzten gleichen Buchung vor.
- **Vergleiche:** Vormonat und Vorjahr, größte Veränderungen und ein 12-Monats-Verlauf pro Kategorie in der Übersicht.
- **Einrichtungsassistent** für Google Drive unter Einstellungen.
- **Bericht (PDF):** Button „Bericht (PDF)" in der Übersicht. Im Druckfenster „Als PDF speichern" wählen.

### Update einspielen
1. Alle Dateien und die Ordner `icons` und `fonts` aus der ZIP-Datei in dein GitHub-Repository hochladen und vorhandene Dateien ersetzen.
2. Die Seite im Browser mit Strg+F5 neu laden. Auf dem Handy die App einmal schließen und neu öffnen. (Zwischenspeicher-Version: finanzen-v6.)
3. Deine Daten bleiben erhalten. Die neuen Funktionen nutzen dieselbe Datei in Google Drive.

## Glaseffekt und Hintergrund (Version 2.1)

Unter **Einstellungen → Darstellung**:
- **Glaseffekt** an oder aus. Bei „An" sind Karten, Kopfzeile, Dialoge und die Tab-Leiste durchscheinend, am Handy schwebt die Leiste unten.
- **Durchsichtigkeit** und **Unschärfe** per Regler.
- **Hintergrund:** Einfarbig, Neutral (Standard), Nebel, Salbei, Sand, Graphit, Aurora, eine eigene Farbe oder ein eigenes Bild.
Die Einstellungen gelten nur für das jeweilige Gerät und werden nicht mit Google Drive abgeglichen. (Zwischenspeicher-Version: finanzen-v7.)

**Update 2.2:** Das Aussehen (Design hell/dunkel, Glaseffekt, Regler, Hintergrund, Farbe und Bild) wird jetzt mit Google Drive abgeglichen und gilt auf PC und Handy gleich. Dafür muss auf beiden Geräten Google Drive verbunden sein. Dein Bild wird dafür auf maximal 1200 Pixel verkleinert. (Zwischenspeicher-Version: finanzen-v8.)

**Update 2.4:** Beim Aktualisieren löscht das Haushaltsbuch nur noch seinen eigenen Zwischenspeicher. So bleibt die Schwester-App "Hauskosten" unter derselben Adresse auch offline nutzbar.

**Update 2.5:** Beträge mit Tausenderpunkt ohne Komma werden richtig gelesen: "1.234" sind jetzt 1.234 € statt 1,23 €.

**Update 2.6:** Neue Adressen für Manifest und Icons, damit das App-Symbol nach einer Neuinstallation wieder erscheint. (Zwischenspeicher-Version: finanzen-v12.)

## Belege fotografieren (Version 3.0)

Unter **Buchungen → Plus → "Beleg fotografieren"**:
1. Foto aufnehmen oder aus der Galerie wählen. Drehen und zuschneiden geht direkt im Dialog.
2. **Beleg lesen** tippen. Die Texterkennung läuft komplett auf dem Gerät, es werden keine Daten verschickt. Beim ersten Mal lädt die App einmalig ca. 5 MB nach, danach geht es auch offline.
3. Datum, Shop, Summe, Zahlart und Kategorie werden vorausgefüllt. Gelb markierte Felder sind unsicher. Alles lässt sich ändern.
4. Mit **+ Weitere Kategorie** teilst du die Summe auf. Der Rest bleibt automatisch bei der ersten Kategorie. Jede Kategorie wird eine eigene Buchung, Budgets und Auswertungen rechnen normal weiter.
5. Das Foto liegt auf dem Gerät und, wenn Google Drive verbunden ist, im Ordner "Haushaltsbuch". In der Buchung steht **Beleg ansehen**.

Hinweise: Lies die Summe immer kurz gegen. Bei knittrigem Thermopapier oder schiefen Fotos irrt die Erkennung manchmal. Der Shop wird mit deinen früheren Buchungen abgeglichen, dann übernimmt die App die Kategorie vom letzten Einkauf dort.

Die Texterkennung ist die freie Bibliothek Tesseract.js (Apache-2.0) mit den schnellen deutschen Sprachdaten (tessdata_fast). Lizenzen liegen in `vendor/tesseract`. (Zwischenspeicher-Version: finanzen-v13.)

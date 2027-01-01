# Cypress Mobile v0.7.0 — Γρήγορη εκκίνηση

Το CLI επιλέγει μόνο του backend:

- **Windows 11 x64:** native Android Emulator με WHPX. Δεν χρειάζεται Docker, Android Studio, Java ή Appium εγκατεστημένα χειροκίνητα.
- **Linux x86_64:** Docker Engine + Compose και πρόσβαση σε KVM. Τα απαραίτητα εγκαθίστανται στο image.
- **Windows μέσω WSL2 + Docker:** πειραματική επιλογή μόνο εφόσον το Linux περιβάλλον και ο Docker engine έχουν πραγματική πρόσβαση σε KVM.

Στα Windows χρειάζεται ενεργοποιημένο CPU virtualization στο BIOS/UEFI και Windows Hypervisor Platform από τα Windows Features. Το εργαλείο **δεν** αλλάζει αυτόματα ρυθμίσεις Windows ή BIOS.

Δημιούργησε project και εγκατέστησε κατευθείαν από το npm:

```bash
mkdir mobile-tests
cd mobile-tests
npm init -y
npm install -D cypress-mobile
npx cypress-mobile doctor
```

Διάβασε τους [όρους Android SDK](https://developer.android.com/studio/terms). Εφόσον συμφωνείς:

```bash
npx cypress-mobile run --accept-android-licenses
```

Αυτό κάνει αυτόματα scaffold, πρώτη εγκατάσταση του toolchain, boot του Android emulator, εκκίνηση Appium και εκτέλεση των δύο demo tests. Στις επόμενες εκτελέσεις:

```bash
npx cypress-mobile run
```

Στα Windows το `open` ανοίγει πλέον τον πραγματικό, live Android Emulator σε ξεχωριστό παράθυρο. Πλοηγείσαι κανονικά με taps, swipes και πληκτρολόγηση. Το `open --embedded` ενεργοποιεί προαιρετικά το read-only preview μέσα στο Cypress. Το `run` εκτελεί headless (σε νέο stack). Στο Linux, μετά το επιτυχημένο boot, μπορείς να δεις τη συσκευή στο http://127.0.0.1:6080/vnc.html?autoconnect=1&resize=scale .

## Quick Boot και Device Health Checks (Windows)

Για το Quick Boot (προαιρετικό στη v0.7.0), χρησιμοποίησε:

```powershell
npx cypress-mobile down
npx cypress-mobile up --quick-boot --device pixel-9 --android 15
npx cypress-mobile status
npx cypress-mobile down
npx cypress-mobile up --quick-boot --device pixel-9 --android 15
npx cypress-mobile status
npx cypress-mobile run
```

Κλείσε Cypress/Inspector πριν από το `down`. Μέτρησε τον χρόνο Android services ready που εμφανίζεται. Στην πρώτη εκκίνηση μπορεί να γίνει Cold Boot· η δεύτερη μπορεί να επαναφέρει συμβατό native snapshot του emulator. Αν ο Android emulator δεν γίνει έτοιμος, γίνεται μία προσπάθεια Cold Boot μετά από ασφαλές cleanup. Το `--cold-boot` ή η εκκίνηση χωρίς flag σε νέο stack απενεργοποιεί τα snapshots. Η απλή επαναχρησιμοποίηση ενεργού emulator δεν είναι Quick Boot. Ο χρόνος που αναφέρεται μετρά το Android readiness, δεν αποδεικνύει snapshot restoration.

Το `status` ελέγχει ADB, Android boot, package manager, API level, screen και Appium server, χωρίς αλλαγή της συσκευής ή επέμβαση σε ενεργό test. Στη νέα εκκίνηση γίνεται προσπάθεια να μείνει η οθόνη ξύπνια όσο φορτίζει. Αν ένας ενεργός stack είναι προβληματικός, κλείσε τα tests και χρησιμοποίησε `down` πριν την επανεκκίνηση. Δεν αλλάξαμε ούτε το `cy.mobile.launchApp()` ούτε την υπάρχουσα reset συμπεριφορά των tests. Δεν υπάρχει custom snapshot cache ανά test/spec· το Quick Boot χρησιμοποιεί μόνο τον ενσωματωμένο μηχανισμό του emulator. Τα snapshots μπορούν να διατηρούν δεδομένα εφαρμογών: χρησιμοποίησε dedicated test device χωρίς ευαίσθητα δεδομένα.

Στο Windows x64/WHPX PC του maintainer (16 GB RAM), με Pixel 9-like / Android 15, μετρήθηκαν 34,1 s Cold Boot, 32,7 s πρώτη Quick Boot εκκίνηση και 10,0 s δεύτερη Quick Boot εκκίνηση έως Android services ready (70,7% μικρότερος χρόνος έναντι Cold Boot). Οι οκτώ έλεγχοι έγιναν PASS στις Quick Boot εκκινήσεις και ο maintainer ανέφερε ότι πέρασαν τα tests. Πρόκειται για μία πραγματική ακολουθία μετρήσεων, όχι εγγυημένη επίδοση ή επιβεβαίωση snapshot restore. Το Quick Boot παραμένει opt-in στη v0.7.0 για ευρύτερο έλεγχο. Το Docker παραμένει αμετάβλητο.

## Mobile Element Inspector

Με το Android και Cypress ήδη ανοιχτά, σε δεύτερο PowerShell στο ίδιο project:

```powershell
npx cypress-mobile inspect
```

1. Μετά το τέλος ή την παύση των tests, πλοηγήσου στο πραγματικό emulator.
2. Στο browser του inspector πάτα **Refresh screen**.
3. Κάνε κλικ σε ένα στοιχείο της εικόνας ή αναζήτησέ το στο UI hierarchy.
4. Διάλεξε locator και ενέργεια, π.χ. Tap ή Assert visible, και πάτα **Copy Cypress code**.

```js
cy.mobile.get("~login-button").tap();
```

Από τη v0.5.2, ο Inspector χρησιμοποιεί `id=` για πλήρη Android resource IDs και ακριβές `Resource ID XPath` για μη πλήρη IDs, ώστε να μην προστίθεται αυτόματα το package name από το Appium. Για παράδειγμα:

```js
cy.mobile.get("xpath=//*[@resource-id='LoginScreen.UsernameField']").type('your text');
```

Αν είχες αντιγράψει παλιό μη πλήρες `id=` selector, άνοιξε ξανά τον Inspector και αντέγραψε τη νέα πρόταση. Τα υπάρχοντα tests σου δεν αλλάζουν αυτόματα.

Ο inspector δημιουργεί προτεινόμενους selectors από το πραγματικό native hierarchy. Δεν είναι live streaming και δεν κάνει taps στη συσκευή: για πλοήγηση χρησιμοποίησε το παράθυρο του emulator. Τα snapshots ανανεώνονται μόνο χειροκίνητα, χωρίς δεύτερο Appium session ή polling. Μην κάνεις refresh όσο εκτελούνται tests. Αν έχει κλείσει η εφαρμογή στο τέλος του spec, άνοιξέ την χειροκίνητα από το Android. Με Ctrl+C στο τερματικό του inspector κλείνει μόνο ο inspector. Για να εμφανιστεί μόνο το URL, χρησιμοποίησε `inspect --no-browser`.

```bash
npx cypress-mobile status
npx cypress-mobile logs --no-follow
npx cypress-mobile down
```

## Επιλογή συσκευής (Windows x64)

```powershell
npx cypress-mobile devices
npx cypress-mobile down
npx cypress-mobile up --device pixel-9 --android 15 --accept-android-licenses
npx cypress-mobile inspect
```

Η πρώτη εκκίνηση Android 15 κατεβάζει μόνο το πρόσθετο system image όταν υπάρχει ήδη το SDK/toolchain. Διαθέσιμα: `samsung-s24` (14), `samsung-s25` (15), `pixel-8` (14), `pixel-9` (15), `tablet` (14/15). Μπορείς να χρησιμοποιήσεις τις ίδιες επιλογές και στο `open` ή `run` πριν το `--`. Το `down` δεν διαγράφει τα δεδομένα AVD. Κάθε συνδυασμός έχει ξεχωριστά δεδομένα, ενώ το τελευταίο προφίλ επαναχρησιμοποιείται όταν δεν δώσεις επιλογές. Ο Inspector δείχνει profile, Android version και API level. Τα προφίλ είναι προσεγγίσεις hardware και όχι πραγματικές συσκευές ή One UI. Στο Linux Docker προς το παρόν υποστηρίζεται μόνο το S24-like/Android 14. Κλείσε Cypress/Inspector πριν αλλάξεις συσκευή. Το Pixel 9-like / Android 15 επιβεβαιώθηκε από τον maintainer σε Windows, με τα δύο demo tests πράσινα και τον Inspector να εμφανίζει Android 15 / API 35. Το tablet παραμένει πειραματικό: αναφέρθηκε απώλεια του UiAutomator2 instrumentation κατά τη λήψη screenshot μετά από αποτυχία test, χωρίς επιβεβαιωμένη αιτία. Για τώρα προτίμησε phone profile.


## Δική σου εφαρμογή APK (v0.5.0)

Κλείσε το Cypress GUI και άφησε τον managed Android emulator ανοιχτό. Σε PowerShell στο project:

```powershell
npx cypress-mobile up
npx cypress-mobile inspect
```

Στον Inspector:

1. **Load APK:** διάλεξε το APK από τον υπολογιστή. Το αρχείο αποθηκεύεται τοπικά στο `apps/` και εντοπίζονται αυτόματα package, launch activity και version.
2. **Install & Launch:** εγκαθιστά και ανοίγει την εφαρμογή στον πραγματικό emulator. Ανανεώνει την εικόνα του inspector μετά από επιτυχημένο launch.
3. **Generate Cypress config:** δημιουργεί ξεχωριστό config, support file και ένα starter launch/screenshot spec. Δεν αλλάζει τα υπάρχοντα tests.
4. **Copy run command:** επικόλλησε την εντολή σε δεύτερο τερματικό, για να ανοίξεις το Cypress με το συγκεκριμένο config.

Πλοηγήσου ελεύθερα στον emulator πριν ανοίξεις το Cypress, πάτα Refresh screen και πάρε τους selectors που χρειάζεσαι. Η εγκατάσταση μπλοκάρεται αν υπάρχει ενεργό Appium session. Μην ξεκινάς tests κατά την εγκατάσταση. Υποστηρίζονται standalone APK έως 512 MiB, όχι AAB/split APK. Χρησιμοποίησε δικά σου ή έμπιστα APK συμβατά με το επιλεγμένο Android 14/15 x86_64 emulator. Αν υπάρχουν πολλαπλές launch activities, επιλέγεται η πρώτη. Η επιλογή APK δεν διατηρείται μετά από restart του inspector, αλλά το αποθηκευμένο αρχείο και τα generated files παραμένουν στο project. Μην ανεβάζεις ιδιωτικά APK σε δημόσιο GitHub repository.

Τα selectors και το API είναι ίδια σε Windows και Linux.

```js
cy.mobile.launchApp();
cy.mobile.get('~login-button').tap();
cy.mobile.get('~welcome-message').should('be.visible');
cy.mobile.screenshot('success');
```

**Σημαντικό:** το πρώτο setup χρειάζεται internet, αρκετό χώρο και χρόνο. Το package διατίθεται στο [npm registry](https://www.npmjs.com/package/cypress-mobile). Δεν διατίθεται προδημοσιευμένο Docker image. Το Samsung S24 profile δεν είναι γνήσιο One UI. Ο χρήστης επιβεβαίωσε και τα δύο πραγματικά demo tests του v0.2.0 σε Windows. Το v0.3.0 συνδέθηκε αλλά παρουσίασε υπερμεγέθη εικόνα, ANR και Appium timeout. Ο χρήστης επιβεβαίωσε και το v0.3.1 σε Windows. Ο χρήστης επιβεβαίωσε και τον inspector του v0.4.0 και τα δύο tests μετά από χειροκίνητο κλείσιμο του Pixel Launcher ANR. Το v0.5.0 χρειάζεται νέα πραγματική δοκιμή με δικό σου APK· δεν διορθώνει το συγκεκριμένο ANR. Δες το VALIDATION.md.

## Αναβάθμιση από παλαιότερη έκδοση

Κλείσε το Cypress GUI και, στο ήδη υπάρχον project:

```powershell
npx cypress-mobile down
npm install -D cypress-mobile@latest
Remove-Item Env:MOBILE_VIEWER,Env:MOBILE_HEADLESS,Env:MOBILE_WINDOWLESS -ErrorAction SilentlyContinue
npx cypress-mobile open
```

Το SDK/Appium/Cypress cache και το AVD δεν αλλάζουν. Δεν χρειάζεται επαναληπτική εγκατάσταση SDK. Άνοιξε το demo spec μέσα στο Cypress. Το native emulator είναι πλέον η προεπιλογή. Για embedded preview χρησιμοποίησε `open --embedded` αφού κλείσεις το υπάρχον stack.

// Paneeli: tämän sivuston asetukset. Kaikki kentät ovat vapaaehtoisia; puuttuvat tulevat oletuksista
// (api/_config.mjs). Muutos tulee voimaan seuraavassa buildissa / julkaisussa.
export default {
  // Ylläpidon nimi ja ilme: "<name> ylläpito", logo kirjautumissivulla ja paneelissa, korostusvärit.
  brand: {
    name: "Hyvinkään Oloneuvokset",
    logo: "/img/muoto.png",
    accent: "#4D3E31",        // painikkeet, korostukset
    accentDark: "#3A2E24",    // pylväät, linkit
    ink: "#3A2E24",           // tumma pohja ja teksti
    cream: "#FFFFF3",         // paneelin taustaväri
  },
  site: {
    url: "https://hyvinkaanoloneuvokset.fi", // julkinen osoite (setup.sh:n lopputeksti)
    home: "/",                 // sivu, joka aukeaa paneeliin ensimmäisenä, esim. "/fi"
  },
  // Evästeiden ja selaimen tallennusten nimien alku. Älä vaihda käyttöönoton jälkeen
  // (kirjautumiset ja keskeneräiset luonnokset ovat näillä nimillä).
  prefix: "hyvinkaanoloneuv",
  // Kielikansiot polussa (/fi/…, /sv/…). Sivut ilman kielikansiota ovat defaultLang-kielisiä.
  languages: { fi: "Suomi" },
  defaultLang: "fi",
  build: {
    skipDirs: ["demo", "sopimus"],              // kansiot, joita ei julkaista (esim. "ref", "data")
    skipFiles: ["HANDOFF.md"],
    skipClasses: ["nav", "skip"],
    containerClasses: [],      // lohkot, joita voi piilottaa / siirtää / kopioida (esim. "card", "step")
    containerParents: [],      // näiden luokkien lapset ovat lohkoja
  },
  // Näytetään, mutta ei muokata (esim. raportin luvut):
  // lock: { pattern: /CO₂|Luke/i, note: "Luvut ovat raportista. Niitä muutetaan kehittäjän kautta." },
  lock: null,
  // Mitkä sivut paneeli listaa ja millä nimellä. Oletus: kaikki sivut, ryhmiteltynä polun mukaan
  // ilman kielikansiota. Oma sääntö: (file, { title }) => ({ group, lang, order }) tai null = piilossa.
  // pages: (file, { title }) => file.startsWith("drafts/") ? null : { group: title, lang: "fi", order: 1 },
  analytics: {
    labels: {},                // tapahtuman nimi paneelissa: { "kauppa.fi": "Verkkokauppa" }
    highlight: [],             // nämä lasketaan pääluvuksi "klikkaukset"
    highlightLabel: "Klikkaukset kauppoihin",
    rules: [],                 // linkin nimeäminen polun mukaan: [{ host: "kauppa.fi", pathPrefix: "/toive", event: "kauppa.fi/toive" }]
  },
  // Yhteiset tiedot: muokataan kerran paneelin Sisältö-osiossa, päivittyvät kaikille sivuille.
  // HTML:ssä: <a data-shared="puhelin" href="tel:…">040 …</a>, <div data-shared="aukiolo">…</div>
  // Tyypit: text, textarea, phone, email, link, date, image, color (taustaväri), choice (valinta napeilla, options: [...]). Monta kenttää yhdessä elementissä: data-field="tunnus vari". Kieliversioille omat avaimet (aukiolo, aukiolo_en).
  shared: {
    // Sivuston värit: cssVar vaihtaa sivun värimuuttujan kaikilla sivuilla. "Ei väriä" = alkuperäinen väri.
    vari_tausta: { label: "Väri: sivun tausta", type: "color", cssVar: "--cream" },
    vari_teksti: { label: "Väri: leipäteksti", type: "color", cssVar: "--ink" },
    vari_ruskea: { label: "Väri: otsikot ja tummat osiot", type: "color", cssVar: "--brown" },
    vari_ruskea_tumma: { label: "Väri: alatunniste (tummin)", type: "color", cssVar: "--brown-deep" },
    vari_turkoosi: { label: "Väri: korostus (turkoosi)", type: "color", cssVar: "--teal" },
    vari_vihrea: { label: "Väri: tehoste (vihreä)", type: "color", cssVar: "--lime" },
    vari_pinkki: { label: "Väri: tehoste (pinkki)", type: "color", cssVar: "--pink" },
    vari_harmaa: { label: "Väri: vaalea pohja (harmaa)", type: "color", cssVar: "--mist" },
  },
  // Listat, joita muokataan lomakkeella (uutiset, ruokalista, tapahtumat). HTML:ssä:
  //   <ul data-collection="uutiset" data-limit="3" data-empty="Ei uutisia.">
  //     <li data-item><time data-field="pvm" datetime="2026-11-01">1.11.2026</time><h3 data-field="otsikko">…</h3>
  //       <p data-field="teksti">…</p><img data-field="kuva" src="…" alt="…"><a data-field="linkki" href="…">Lue lisää</a></li>
  //   </ul>
  // Ensimmäinen data-item on pohja; HTML:n kohteet ovat lähtösisältö. Tyhjä kenttä poistaa elementin.
  // sort: "date" = uusin ensin, "manual" = järjestys paneelista. data-limit näyttää vain n ensimmäistä.
  collections: {
    // Kristallitanssit ja muut tapahtumat samassa kalenterissa. Sivu erottelee ne tyyppi-kentän mukaan:
    // "Kristallitanssit" = tanssit, "Muu tapahtuma" = muut tapahtumat. Paneelissa isot valintanapit (type "choice").
    tapahtumat: {
      label: "Tapahtumakalenteri", item: "tapahtuma", sort: "upcoming",
      showMonths: 3, // sivun kalenteri näyttää näin monta kuukautta eteenpäin (index.html:n skripti); paneeli kertoo sen
      fields: {
        pvm: { label: "Päivä", type: "date", required: true },
        tyyppi: { label: "Mikä tapahtuma?", type: "choice", options: ["Kristallitanssit", "Muu tapahtuma"], required: true, default: "Kristallitanssit" },
        esiintyja: { label: "Esiintyjä (tai muun tapahtuman nimi)", type: "text" },
        aika: { label: "Kellonaika", type: "text", default: "klo 12–15" },
        hinta: { label: "Lippu", type: "text", default: "15 €" },
        paikka: { label: "Paikka", type: "text", default: "Hyvinkään Järjestötalo" },
        lisatieto: { label: "Lisätieto", type: "textarea" },
      },
    },
  },
  // cms/setup.sh käyttää näitä
  deploy: {
    repo: "oloneuvokset/hyvinkaan-oloneuvokset",     // GitHub-repo, johon julkaisut tallennetaan
    branch: "main",
    vercelScope: "",           // Vercel-tiimi (tyhjä = oma tili)
  },
};

// The currency of the country a search looks in (E37-4, public issue 113):
// "Pays at least" is an amount in it, and a posting in another currency is
// kept or left out as the search says. Nothing is ever converted.

/** Each currency's countries, by ISO 3166-1 code. A country missing here has no currency this knows. */
const COUNTRIES_OF: Record<string, string> = {
  EUR: "ad at ax be bg bl cy de ee es fi fr gf gp gr hr ie it lt lu lv mc me mf mq mt nl pm pt re si sk sm tf va xk yt",
  USD: "us as bq ec fm gu io mh mp pr pw sv tc tl um vg vi",
  GBP: "gb gg gs im je",
  CHF: "ch li",
  AUD: "au cc cx hm ki nf nr tv",
  NZD: "nz ck nu pn tk",
  DKK: "dk fo gl",
  NOK: "no bv sj",
  XOF: "bj bf ci gw ml ne sn tg",
  XAF: "cm cf cg ga gq td",
  XCD: "ag ai dm gd kn lc ms vc",
  XPF: "nc pf wf",
  XCG: "cw sx",
  ILS: "il ps",
  MAD: "ma eh",
  AED: "ae", AFN: "af", ALL: "al", AMD: "am", AOA: "ao", ARS: "ar", AWG: "aw", AZN: "az", BAM: "ba", BBD: "bb", BDT: "bd", BHD: "bh", BIF: "bi", BMD: "bm", BND: "bn", BOB: "bo",
  BRL: "br", BSD: "bs", BTN: "bt", BWP: "bw", BYN: "by", BZD: "bz", CAD: "ca", CDF: "cd", CLP: "cl", CNY: "cn", COP: "co", CRC: "cr", CUP: "cu", CVE: "cv", CZK: "cz", DJF: "dj",
  DOP: "do", DZD: "dz", EGP: "eg", ERN: "er", ETB: "et", FJD: "fj", FKP: "fk", GEL: "ge", GHS: "gh", GIP: "gi", GMD: "gm", GNF: "gn", GTQ: "gt", GYD: "gy", HKD: "hk", HNL: "hn",
  HTG: "ht", HUF: "hu", IDR: "id", INR: "in", IQD: "iq", IRR: "ir", ISK: "is", JMD: "jm", JOD: "jo", JPY: "jp", KES: "ke", KGS: "kg", KHR: "kh", KMF: "km", KPW: "kp", KRW: "kr",
  KWD: "kw", KYD: "ky", KZT: "kz", LAK: "la", LBP: "lb", LKR: "lk", LRD: "lr", LSL: "ls", LYD: "ly", MDL: "md", MGA: "mg", MKD: "mk", MMK: "mm", MNT: "mn", MOP: "mo", MRU: "mr",
  MUR: "mu", MVR: "mv", MWK: "mw", MXN: "mx", MYR: "my", MZN: "mz", NAD: "na", NGN: "ng", NIO: "ni", NPR: "np", OMR: "om", PAB: "pa", PEN: "pe", PGK: "pg", PHP: "ph", PKR: "pk",
  PLN: "pl", PYG: "py", QAR: "qa", RON: "ro", RSD: "rs", RUB: "ru", RWF: "rw", SAR: "sa", SBD: "sb", SCR: "sc", SDG: "sd", SEK: "se", SGD: "sg", SHP: "sh", SLE: "sl", SOS: "so",
  SRD: "sr", SSP: "ss", STN: "st", SYP: "sy", SZL: "sz", THB: "th", TJS: "tj", TMT: "tm", TND: "tn", TOP: "to", TRY: "tr", TTD: "tt", TWD: "tw", TZS: "tz", UAH: "ua", UGX: "ug",
  UYU: "uy", UZS: "uz", VES: "ve", VND: "vn", VUV: "vu", WST: "ws", YER: "ye", ZAR: "za", ZMW: "zm", ZWG: "zw",
};

const BY_COUNTRY = new Map(Object.entries(COUNTRIES_OF).flatMap(([currency, countries]) => countries.split(" ").map((country) => [country, currency] as const)));

/** "EUR" for "de"; empty for a country this has no currency for, or for none. */
export const currencyOfCountry = (country: string | null | undefined): string => BY_COUNTRY.get((country ?? "").trim().toLowerCase()) ?? "";

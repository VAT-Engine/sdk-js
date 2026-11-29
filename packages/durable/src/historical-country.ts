// Assigned ISO 3166-1 alpha-2 codes. Extract only the code column from the public snapshot.
// https://github.com/datasets/country-list/blob/ca393dfa16db21ce07be77902c1c129d63c86d9f/data.csv
const assignedCountryCodes = new Set(`
AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL
BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV
CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD
GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM
IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK
LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW
MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR
PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS
ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY
UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW
`.trim().split(/\s+/u));

// Unicode White_Space agrees with Go strings.TrimSpace, including U+0085 and excluding U+FEFF.
const outerSpace = /^\p{White_Space}+|\p{White_Space}+$/gu;

export function hasExplicitCountry(value: unknown): boolean {
  if (value === undefined) return false;
  if (typeof value !== "string") throw new TypeError();
  const trimmed = value.replace(outerSpace, "");
  if (trimmed === "") return false;
  // Go applies a single-rune uppercase mapping. Exclude JavaScript expansions such as ß to SS.
  const capitals = Array.from(trimmed, letter => letter.toUpperCase());
  if (capitals.some(letter => !/^[A-Z]$/u.test(letter)) || !assignedCountryCodes.has(capitals.join(""))) {
    throw new TypeError();
  }
  return true;
}

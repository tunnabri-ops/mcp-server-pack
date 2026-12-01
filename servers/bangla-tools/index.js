/* bangla-tools — Bangla digits and the Bangla (Bangabda) calendar over MCP.
 * Calendar: the official Bangladesh calendar as revised in 2019
 * (Bangla Academy). Pohela Boishakh is always 14 April. The first six
 * months have 31 days, Kartik–Magh and Choitro have 30, Falgun has 29
 * (30 when the Gregorian year it falls in is a leap year). The Bangla
 * year is the Gregorian year minus 593 from 14 April, minus 594 before.
 * The reformed rules apply from 14 April 1987 (1394 BS); earlier dates
 * get a warning because the old calendar can differ by a day.
 * Tools: to_bangla_digits, to_english_digits, bangla_date.
 */
import { z } from "zod";
import { createServer as newMcpServer, text, serveStdio, isMainModule } from "../../shared/mcp.js";

const BN_DIGITS = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];
const EN_DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

const MONTHS = [
  { en: "Boishakh", bn: "বৈশাখ", days: 31, season_en: "Summer", season_bn: "গ্রীষ্ম" },
  { en: "Joishtho", bn: "জ্যৈষ্ঠ", days: 31, season_en: "Summer", season_bn: "গ্রীষ্ম" },
  { en: "Ashar", bn: "আষাঢ়", days: 31, season_en: "Monsoon", season_bn: "বর্ষা" },
  { en: "Shrabon", bn: "শ্রাবণ", days: 31, season_en: "Monsoon", season_bn: "বর্ষা" },
  { en: "Bhadro", bn: "ভাদ্র", days: 31, season_en: "Autumn", season_bn: "শরৎ" },
  { en: "Ashwin", bn: "আশ্বিন", days: 31, season_en: "Autumn", season_bn: "শরৎ" },
  { en: "Kartik", bn: "কার্তিক", days: 30, season_en: "Late autumn", season_bn: "হেমন্ত" },
  { en: "Ogrohayon", bn: "অগ্রহায়ণ", days: 30, season_en: "Late autumn", season_bn: "হেমন্ত" },
  { en: "Poush", bn: "পৌষ", days: 30, season_en: "Winter", season_bn: "শীত" },
  { en: "Magh", bn: "মাঘ", days: 30, season_en: "Winter", season_bn: "শীত" },
  { en: "Falgun", bn: "ফাল্গুন", days: 29, season_en: "Spring", season_bn: "বসন্ত" },
  { en: "Choitro", bn: "চৈত্র", days: 30, season_en: "Spring", season_bn: "বসন্ত" },
];

function isGregorianLeap(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** Convert a Gregorian date (UTC, YYYY-MM-DD) to the Bangla calendar. */
export function toBanglaDate(isoDate) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) throw new Error("date must be YYYY-MM-DD.");
  const gy = Number(m[1]);
  const gm = Number(m[2]);
  const gd = Number(m[3]);
  const date = new Date(Date.UTC(gy, gm - 1, gd));
  if (date.getUTCFullYear() !== gy || date.getUTCMonth() !== gm - 1 || date.getUTCDate() !== gd) {
    throw new Error("Not a real calendar date.");
  }
  // Bangla year starts 14 April. Before that, the previous Bangla year.
  const startsThisYear = gm > 4 || (gm === 4 && gd >= 14);
  const startYear = startsThisYear ? gy : gy - 1;
  const banglaYear = startYear - 593;
  const start = Date.UTC(startYear, 3, 14); // 14 April
  const offsetDays = Math.floor((date.getTime() - start) / 86400000);
  // Falgun (index 10) has 30 days when the Gregorian year it falls in is a leap year.
  const falgunDays = isGregorianLeap(startYear + 1) ? 30 : 29;
  const lengths = MONTHS.map((mo, i) => (i === 10 ? falgunDays : mo.days));
  let remaining = offsetDays;
  let monthIndex = 0;
  while (monthIndex < 12 && remaining >= lengths[monthIndex]) {
    remaining -= lengths[monthIndex];
    monthIndex++;
  }
  const month = MONTHS[monthIndex];
  const day = remaining + 1;
  const warning =
    date.getTime() < Date.UTC(1987, 3, 14)
      ? "The reformed calendar rules apply from 14 April 1987 (1394 BS); this date uses the old calendar and can differ by a day."
      : null;
  return {
    gregorian: isoDate,
    bangla: {
      day,
      month_en: month.en,
      month_bn: month.bn,
      year: banglaYear,
      season_en: month.season_en,
      season_bn: month.season_bn,
    },
    formatted_en: `${day} ${month.en} ${banglaYear}`,
    formatted_bn: `${String(day).split("").map((d) => BN_DIGITS[Number(d)]).join("")} ${month.bn} ${String(banglaYear).split("").map((d) => BN_DIGITS[Number(d)]).join("")}`,
    ...(warning ? { warning } : {}),
  };
}

export function createServer() {
  const server = newMcpServer("bangla-tools", "1.0.0");

  server.tool(
    "to_bangla_digits",
    "Convert English digits (0-9) in any text to Bangla digits (০-৯). Other characters are left unchanged.",
    { text: z.string().describe("Text containing English digits, e.g. '2026'") },
    async ({ text: input }) =>
      text({ input, output: input.replace(/[0-9]/g, (d) => BN_DIGITS[Number(d)]) }),
  );

  server.tool(
    "to_english_digits",
    "Convert Bangla digits (০-৯) in any text to English digits (0-9). Other characters are left unchanged.",
    { text: z.string().describe("Text containing Bangla digits, e.g. '২০২৬'") },
    async ({ text: input }) =>
      text({
        input,
        output: input.replace(/[০-৯]/g, (d) => EN_DIGITS[BN_DIGITS.indexOf(d)]),
      }),
  );

  server.tool(
    "bangla_date",
    "Convert a Gregorian date to the Bangla (Bangabda) calendar — Bangladesh official calendar, 2019 revision. Defaults to today in Dhaka time (UTC+6).",
    {
      date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.")
        .optional()
        .describe("Gregorian date, e.g. 2026-02-21. Omit for today."),
    },
    async ({ date }) => {
      const iso = date || new Date(Date.now() + 6 * 3600 * 1000).toISOString().slice(0, 10);
      return text(toBanglaDate(iso));
    },
  );

  return server;
}

if (isMainModule(import.meta.url)) {
  serveStdio(createServer()).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

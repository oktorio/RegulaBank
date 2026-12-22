const Catalog = (() => {
  "use strict";

  function normalize(value) {
    return String(value || "").toLowerCase().normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  }

  function parse(input) {
    const text = normalize(input).replace(/\bpasal(\d)/g, "pasal $1")
      .replace(/^(pasal \d+[a-z]?(?: ayat \d+)?(?: huruf [a-z])?) (?:dalam |pada )?((?:seojk|pojk|padk) ?\d.*)$/, "$2 $1");
    // Understand both "SEOJK 29/2022" and "29/SEOJK.03/2022".
    const match = text.match(/^(?:(seojk|pojk|padk)\s*)?(?:no(?:mor)? )?(\d{1,3}) (?:((?:seojk|pojk|padk))(?: ?03)? )?(?:tahun )?((?:19|20)\d{2})(?: |$)/);
    const prefix = !match && text.match(/^(pojk|seojk|padk)(?: |$)/);
    const rest = match ? text.slice(match[0].length) : prefix ? text.slice(prefix[0].length) : text;
    const type = match ? match[1] || match[3] : prefix?.[1];
    const terms = rest.split(" ").filter(Boolean);
    const groups = terms.map(term => [term, ...(
      Object.prototype.hasOwnProperty.call(SEARCH_SYNONYMS, term) ? SEARCH_SYNONYMS[term] : []
    ).map(normalize)]);
    return {
      text, rest, terms, groups, reference: !!match,
      accepts: item => (!type || item.type.toLowerCase() === type)
        && (!match || item.id.endsWith("-" + Number(match[2]) + "-" + match[4]))
    };
  }

  function contains(field, term) {
    if (term.length < 4 || /\d/.test(term) || term === "pojk" || term === "seojk") {
      return (" " + field + " ").includes(" " + term + " ");
    }
    return field.includes(term);
  }

  function levenshteinAtMostOne(left, right) {
    if (left === right) return true;
    if (Math.abs(left.length - right.length) > 1) return false;
    let edits = 0;
    let i = 0;
    let j = 0;
    while (i < left.length && j < right.length) {
      if (left[i] === right[j]) {
        i += 1;
        j += 1;
      } else {
        edits += 1;
        if (edits > 1) return false;
        if (left.length > right.length) i += 1;
        else if (right.length > left.length) j += 1;
        else {
          i += 1;
          j += 1;
        }
      }
    }
    return edits + (i < left.length || j < right.length ? 1 : 0) <= 1;
  }

  function index(items) {
    return items.map(item => ({
      item,
      number: normalize(item.type + " " + item.number + " " + item.id),
      title: normalize(item.title),
      words: normalize(item.title + " " + item.topics.join(" ")).split(" "),
      content: normalize([item.summary, item.content, item.category, item.topics.join(" "),
        item.aliases.join(" "), item.changeSummary].join(" "))
    }));
  }

  function score({ item, number, title, content, words }, q) {
    if (!q.accepts(item)) return 0;
    if (!q.rest) return 1;
    if (/\bpasal\s+\d/.test(q.rest)) return 0; // Route article references to extracted text.
    let points = 1;
    for (const group of q.groups) {
      const best = Math.max(...group.map((term, i) => {
        const weight = contains(number, term) ? 40 : contains(title, term) ? 25 : contains(content, term) ? 10 : 0;
        return i ? weight / 2 : weight;
      }));
      if (best) points += best;
      else if (/^[a-z]{5,}$/.test(group[0]) && words.some(word => levenshteinAtMostOne(word, group[0]))) points++;
      else return 0;
    }
    return points + (title.includes(q.rest) ? 60 : 0) + (number.includes(q.rest) ? 80 : 0);
  }

  return { parse, index, score };
})();

package id.regulabank.app;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Offsets always refer to the original extraction, including punctuation and line breaks. */
final class PdfText {
    private static final Pattern FILE = Pattern.compile("(?m)^# FILE: ([^\\r\\n]+)\\r?\\n");
    private static final Pattern TOKEN = Pattern.compile("[\\p{L}\\p{N}]+");
    private static final int SECTION = 3200;

    private PdfText() {}

    static Pattern phrase(String query) {
        Matcher words = TOKEN.matcher(query);
        StringBuilder expression = new StringBuilder();
        while (words.find()) {
            if (expression.length() > 0) expression.append("[^\\p{L}\\p{N}]++");
            expression.append(Pattern.quote(words.group()));
        }
        if (expression.length() == 0) return null;
        return Pattern.compile("(?<![\\p{L}\\p{N}])" + expression + "(?![\\p{L}\\p{N}])",
                Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    }

    static final class Passage {
        final String file;
        final String text;
        final int previous;
        final int next;
        final int mark;
        final int length;
        final int hit;
        final int count;
        int previousFile;
        int nextFile;

        Passage(String index, String file, int start, int end, int offset, int from, int to,
                int hit, int count) {
            this.file = file;
            int a = Math.max(start, offset);
            int b = Math.min(end, a + SECTION);
            if (b < end && Character.isLowSurrogate(index.charAt(b))) b--;
            text = index.substring(a, b);
            previous = a == start ? -1 : Math.max(start, a - SECTION);
            next = b == end ? -1 : b;
            mark = from >= a && from < b ? from - a : -1;
            length = mark < 0 ? 0 : Math.min(b, to) - from;
            this.hit = hit;
            this.count = count;
        }
    }

    // A PDF attachment boundary is never part of a search or displayed as regulation text.
    static Passage read(String index, String query, int requestedHit, int offset) {
        Matcher headers = FILE.matcher(index);
        List<Integer> starts = new ArrayList<>();
        List<Integer> ends = new ArrayList<>();
        List<String> files = new ArrayList<>();
        while (headers.find()) {
            if (!starts.isEmpty()) ends.add(headers.start());
            starts.add(headers.end());
            files.add(headers.group(1));
        }
        if (starts.isEmpty()) return null;
        ends.add(index.length());
        Pattern pattern = phrase(query);
        int count = 0, file = -1, from = -1, to = -1;
        if (pattern != null) {
            Matcher matches = pattern.matcher(index);
            for (int i = 0; i < starts.size(); i++) {
                matches.region(starts.get(i), ends.get(i));
                while (matches.find()) {
                    if (count == requestedHit) {
                        file = i;
                        from = matches.start();
                        to = matches.end();
                    }
                    count++;
                }
            }
            if (file < 0) return null;
        } else if (!query.trim().isEmpty()) {
            return null;
        }
        if (offset >= 0 || pattern == null) {
            file = 0;
            while (file + 1 < starts.size() && offset >= starts.get(file + 1)) file++;
        }
        int start = starts.get(file), end = ends.get(file);
        int position = offset >= 0 ? Math.min(offset, end) : Math.max(start, from - 180);
        Passage part = new Passage(index, files.get(file), start, end, position, from, to, requestedHit, count);
        part.previousFile = file > 0 ? starts.get(file - 1) : -1;
        part.nextFile = file + 1 < starts.size() ? starts.get(file + 1) : -1;
        return part;
    }
}

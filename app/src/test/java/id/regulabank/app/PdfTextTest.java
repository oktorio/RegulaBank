package id.regulabank.app;

import org.junit.Test;
import static org.junit.Assert.*;

public class PdfTextTest {
    private static final String INDEX = "# NARADA offline PDF index\n\n# FILE: main.pdf\n"
            + "Pasal 11\nPasal 1A\nPasal\n1\n(1) Bank wajib ... Pasal 10.\n"
            + "# FILE: faq.pdf\nPasal 1 disebut dua kali.";

    @Test public void matchesWholeReferencesWithOriginalText() {
        PdfText.Passage first = PdfText.read(INDEX, "pasal 1", 0, -1);
        assertEquals(2, first.count);
        assertEquals("Pasal\n1", first.text.substring(first.mark, first.mark + first.length));
        assertEquals("main.pdf", first.file);
        assertEquals("faq.pdf", PdfText.read(INDEX, "Pasal 1", 1, -1).file);
        assertNull(PdfText.read(INDEX, "pasal 1", 2, -1));
        assertNull(PdfText.read(INDEX, "10 Pasal", 0, -1));
        assertNull(PdfText.read(INDEX, "main.pdf", 0, -1));
        assertNull(PdfText.read(INDEX, "??", 0, -1));
    }

    @Test public void browseWithoutLeakingHeadersOrDroppingText() {
        String text = new String(new char[7000]).replace('\0', 'a');
        String source = "# FILE: long.pdf\n" + text + "\n# FILE: b.pdf\nend";
        PdfText.Passage first = PdfText.read(source, "", 0, -1);
        PdfText.Passage middle = PdfText.read(source, "", 0, first.next);
        PdfText.Passage last = PdfText.read(source, "", 0, middle.next);
        assertEquals(text + "\n", first.text + middle.text + last.text);
        assertEquals(-1, last.next);
        assertEquals("end", PdfText.read(source, "", 0, last.nextFile).text);
        assertEquals(first.text, PdfText.read(source, "", 0, middle.previous).text);
    }
}

package org.foyue.wenchao;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class IncomingTest {

    @Rule public TemporaryFolder tmp = new TemporaryFolder();
    private Incoming in;

    @Before public void setUp() { in = new Incoming(tmp.getRoot()); }

    private static String link(String b, int n) {
        return "foyue-wenchao://move/1?b=" + b + "&n=" + n + "&of=2&c=abc&d=eyJhIjoxfQ";
    }

    @Test public void 收下后重开还在_处理完才清() throws Exception {
        assertTrue(in.save(link("m1", 1)));
        assertTrue(in.save(link("m1", 2)));
        Incoming reopened = new Incoming(tmp.getRoot());
        assertEquals(2, reopened.all().length());
        assertEquals(link("m1", 1), reopened.all().getString(0));
        reopened.clear("m1.1");
        assertEquals(link("m1", 2), reopened.all().getString(0));
        reopened.clear("*");
        assertEquals(0, reopened.all().length());
    }

    @Test public void 同一份再来一次只留一份() {
        in.save(link("m1", 1));
        in.save(link("m1", 1));
        assertEquals(1, in.all().length());
    }

    @Test public void 形状不对的不收() {
        assertFalse(in.save((String) null));
        assertFalse(in.save("https://example.org/"));
        assertFalse(in.save(link("../../x", 1)));
        assertFalse(in.save("foyue-wenchao://move/1?b=a&n=1&of=1&c=a&d=<script>"));
        StringBuilder big = new StringBuilder(link("m1", 1));
        while (big.length() <= 480000) big.append("AAAAAAAAAAAAAAAA");
        assertFalse(in.save(big.toString()));
        assertEquals(0, in.all().length());
    }
}

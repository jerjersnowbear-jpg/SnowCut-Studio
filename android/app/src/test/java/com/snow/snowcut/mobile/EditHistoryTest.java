package com.snow.snowcut.mobile;
import org.junit.Test;
import static org.junit.Assert.*;
public class EditHistoryTest {
 @Test public void roundTrip(){EditHistory h=new EditHistory(40);h.record("a");h.record("b");assertEquals("b",h.undo("c"));assertEquals("a",h.undo("b"));assertNull(h.undo("a"));assertEquals("b",h.redo("a"));assertEquals("c",h.redo("b"));}
 @Test public void branching(){EditHistory h=new EditHistory(2);h.record("a");h.record("b");h.record("c");assertEquals("c",h.undo("d"));h.record("c");assertNull(h.redo("e"));assertEquals("c",h.undo("e"));assertEquals("b",h.undo("c"));assertNull(h.undo("b"));}
 @Test(expected=IllegalArgumentException.class) public void invalidTrim(){Timeline.sourceRange(900,200,1000);}
 @Test(expected=IllegalArgumentException.class) public void overflowTrim(){Timeline.sourceRange(Long.MAX_VALUE,100,1000);}
 @Test(expected=IllegalArgumentException.class) public void edgeSplit(){Timeline.split(100,100);}
 @Test public void validTrim(){Timeline.sourceRange(900,100,1000);Timeline.split(100,50);}
}

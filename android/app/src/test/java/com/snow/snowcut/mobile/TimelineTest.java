package com.snow.snowcut.mobile;
import org.junit.Test;
import static org.junit.Assert.*;
import java.util.Arrays;
public class TimelineTest {
 @Test public void overlappingTracksExtendTimeline(){assertEquals(12000,Timeline.total(Arrays.asList(new long[]{0,5000},new long[]{4000,8000})));}
 @Test public void exclusiveEnd(){assertTrue(Timeline.active(100,500,599));assertFalse(Timeline.active(100,500,600));}
 @Test(expected=IllegalArgumentException.class) public void rejectNegative(){Timeline.end(-1,100);}
 @Test(expected=IllegalArgumentException.class) public void rejectLong(){Timeline.end(59000,2000);}
 @Test(expected=IllegalArgumentException.class) public void rejectNaN(){Timeline.clamp(Float.NaN,0,1);}
 @Test public void sampleClock(){assertEquals(48000,Timeline.samples(1000,48000));}
}

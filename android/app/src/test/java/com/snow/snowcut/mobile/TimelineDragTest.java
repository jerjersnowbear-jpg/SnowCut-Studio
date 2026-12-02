package com.snow.snowcut.mobile;
import org.junit.Test;
import static org.junit.Assert.*;
import java.util.Random;
public class TimelineDragTest{
 @Test public void moveClamps(){assertArrayEquals(new long[]{55000,5000,0},Timeline.drag(0,5000,0,5000,80000,0));}
 @Test public void trimLeft(){assertArrayEquals(new long[]{2000,3000,2000},Timeline.drag(1000,4000,1000,9000,1000,1));}
 @Test public void trimRight(){assertArrayEquals(new long[]{1000,4000,1000},Timeline.drag(1000,3000,1000,5000,9000,2));}
 @Test public void randomBounds(){Random r=new Random(42);for(int i=0;i<100000;i++){long start=r.nextInt(59000),dur=1+r.nextInt((int)(60000-start)),off=r.nextInt(30000),source=off+dur+r.nextInt(30000);long[] v=Timeline.drag(start,dur,off,source,r.nextInt(160001)-80000,r.nextInt(3));Timeline.end(v[0],v[1]);Timeline.sourceRange(v[2],v[1],source);}}
}

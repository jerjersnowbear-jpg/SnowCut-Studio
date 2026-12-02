package com.snow.snowcut.mobile;
import android.content.Context;
import android.graphics.*;
import android.view.*;
import android.os.Handler;
import android.os.Looper;
import java.util.Locale;

final class TimelineView extends View {
 interface Callback {void seek(long time);void select(int index);void edit(int index);void change(int index,long start,long duration,long offset);}
 private final Callback cb;private final Paint p=new Paint(3);private final Handler handler=new Handler(Looper.getMainLooper());
 private Project project=new Project();private int selected=-1;private long playhead=0,span=10000;private float zoom=1;
 private int index=-1,mode=0;private float downX,downY;private long oldStart,oldDuration,oldOffset,newStart,newDuration,newOffset;private boolean moved=false,held=false;
 private final Runnable longPress;
 TimelineView(Context c,Callback cb){super(c);this.cb=cb;longPress=()->{if(index>=0&&!moved){held=true;this.cb.edit(index);}};setFocusable(true);setContentDescription("Multitrack timeline. Drag clips to move, drag edges to trim; hold to edit.");}
 private float dp(float n){return n*getResources().getDisplayMetrics().density;}
 private float header(){return dp(84);}
 private float row(){return dp(52);}
 private float ruler(){return dp(32);}
 void update(Project p,int sel,long time,float z){boolean relayout=project!=p||span!=Math.max(10000,p.duration()+2000)||zoom!=z||getHeight()!=(int)Math.ceil(ruler()+Math.max(1,p.layers.size())*row());project=p;selected=sel;playhead=time;span=Math.max(10000,p.duration()+2000);zoom=z;if(relayout)requestLayout();invalidate();}
 @Override protected void onMeasure(int w,int h){int screen=getResources().getDisplayMetrics().widthPixels;setMeasuredDimension((int)Math.max(screen,header()+dp(44)*span/1000f*zoom),(int)Math.ceil(ruler()+Math.max(1,project.layers.size())*row()));}
 private float x(long t){return header()+t*(getWidth()-header())/span;}
 private long ms(float x){return Math.max(0,Math.min(Timeline.MAX_MS,Math.round((x-header())*span/Math.max(1,getWidth()-header()))));}
 private void color(int c){p.setColor(c);p.setStyle(Paint.Style.FILL);}
 @Override protected void onDraw(Canvas c){super.onDraw(c);c.drawColor(0xff101722);color(0xff263549);c.drawRect(0,0,getWidth(),ruler(),p);p.setTextSize(dp(10));long step=zoom>=3?1000:span>30000?5000:2000;
  for(long t=0;t<=span;t+=step){float xx=x(t);color(0xff304052);c.drawLine(xx,0,xx,getHeight(),p);color(0xffaebdd1);c.drawText(String.format(Locale.US,"%ds",t/1000),xx+dp(3),dp(16),p);}
  if(project.layers.isEmpty()){color(0xffaebdd1);c.drawText("Import media or a title to start",header(),ruler()+dp(26),p);}
  for(int i=project.layers.size()-1;i>=0;i--){Project.Layer l=project.layers.get(i);int visual=project.layers.size()-1-i;float y=ruler()+visual*row();color(i==selected?0xff263849:0xff192432);c.drawRect(0,y,getWidth(),y+row()-dp(2),p);
   color(0xffaebdd1);p.setTextSize(dp(11));c.drawText(l.type.toUpperCase(Locale.US),dp(7),y+dp(19),p);p.setTextSize(dp(10));c.drawText(String.valueOf(i+1),dp(7),y+dp(35),p);
   long start=i==index&&moved?newStart:l.start,dur=i==index&&moved?newDuration:l.duration;float left=x(start),right=Math.max(left+dp(3),x(start+dur));int fill=l.type.equals("audio")?0xff795bc1:l.type.equals("title")?0xffa57932:0xff237d78;
   color(fill);c.drawRoundRect(left,y+dp(5),right,y+row()-dp(7),dp(5),dp(5),p);if(i==selected){p.setColor(0xff60e1c7);p.setStyle(Paint.Style.STROKE);p.setStrokeWidth(dp(2));c.drawRoundRect(left,y+dp(5),right,y+row()-dp(7),dp(5),dp(5),p);color(0xffeaf8ff);c.drawRect(left,y+dp(12),Math.min(right,left+dp(4)),y+row()-dp(14),p);c.drawRect(Math.max(left,right-dp(4)),y+dp(12),right,y+row()-dp(14),p);}
   c.save();c.clipRect(left+dp(6),y,right-dp(5),y+row());color(0xffeff6ff);p.setTextSize(dp(12));c.drawText(l.name,left+dp(8),y+dp(22),p);p.setTextSize(dp(10));c.drawText(String.format(Locale.US,"%.2fs",dur/1000.),left+dp(8),y+dp(38),p);c.restore();
  }color(0xffffd277);p.setStrokeWidth(dp(2));c.drawLine(x(playhead),0,x(playhead),getHeight(),p);
 }
 @Override public boolean onTouchEvent(android.view.MotionEvent e){float ex=e.getX(),ey=e.getY();switch(e.getActionMasked()){
  case MotionEvent.ACTION_DOWN:downX=ex;downY=ey;moved=false;held=false;index=-1;if(ey<ruler()){cb.seek(ms(ex));return true;}int rowIndex=(int)((ey-ruler())/row());int i=project.layers.size()-1-rowIndex;if(i>=0&&i<project.layers.size()){Project.Layer l=project.layers.get(i);float left=x(l.start),right=x(l.start+l.duration);if(ex>=left-dp(7)&&ex<=right+dp(7)){index=i;oldStart=newStart=l.start;oldDuration=newDuration=l.duration;oldOffset=newOffset=l.offset;float edge=Math.min(dp(14),Math.max(dp(3),(right-left)/3));mode=Math.abs(ex-left)<=edge?1:Math.abs(ex-right)<=edge?2:0;cb.select(i);getParent().requestDisallowInterceptTouchEvent(true);handler.postDelayed(longPress,500);return true;}}cb.seek(ms(ex));return true;
  case MotionEvent.ACTION_MOVE:if(index<0||held)return true;if(!moved&&Math.hypot(ex-downX,ey-downY)<dp(7))return true;moved=true;handler.removeCallbacks(longPress);long delta=Math.round((ex-downX)*span/Math.max(1,getWidth()-header()));Project.Layer l=project.layers.get(index);long source=l.type.equals("video")||l.type.equals("audio")?l.sourceDuration:0;long[] result=Timeline.drag(oldStart,oldDuration,oldOffset,source,delta,mode);newStart=result[0];newDuration=result[1];newOffset=result[2];invalidate();return true;
  case MotionEvent.ACTION_UP:handler.removeCallbacks(longPress);getParent().requestDisallowInterceptTouchEvent(false);int changed=index;boolean apply=moved&&!held&&changed>=0;index=-1;moved=false;if(apply&&(oldStart!=newStart||oldDuration!=newDuration||oldOffset!=newOffset))cb.change(changed,newStart,newDuration,newOffset);else if(!held)performClick();invalidate();return true;
  case MotionEvent.ACTION_CANCEL:handler.removeCallbacks(longPress);getParent().requestDisallowInterceptTouchEvent(false);index=-1;moved=false;invalidate();return true;
 }return true;}
 @Override public boolean performClick(){super.performClick();return true;}
 @Override protected void onDetachedFromWindow(){handler.removeCallbacks(longPress);super.onDetachedFromWindow();}
}

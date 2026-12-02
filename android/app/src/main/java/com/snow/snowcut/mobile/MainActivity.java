package com.snow.snowcut.mobile;
import android.app.*;
import android.content.*;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.*;
import android.provider.*;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

public final class MainActivity extends Activity {
 private static final int BG=0xff0c111b,PANEL=0xff192432,TEXT=0xffedf4ff,MUTED=0xff9aadc4,ACCENT=0xff60e1c7;
 private Project project=new Project();private LinearLayout root,tracks,toolbar;private ImageView preview;private TextView time,status;private SeekBar scrub;private long playhead=0;private int selected=-1;
 private final ExecutorService worker=Executors.newSingleThreadExecutor();private final Handler handler=new Handler(Looper.getMainLooper());private int previewGeneration=0;private Bitmap shown;private AtomicBoolean cancel;private boolean exporting=false;
 private final EditHistory history=new EditHistory(40);private File reviewFile;
 private int dp(float n){return Math.round(getResources().getDisplayMetrics().density*n);}
 @Override public void onCreate(Bundle state){super.onCreate(state);try{String s=getPreferences(0).getString("project",null);if(s!=null)project=Project.decode(s);}catch(Exception e){Toast.makeText(this,"Saved project could not be opened",Toast.LENGTH_LONG).show();}
  root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);root.setBackgroundColor(BG);root.setPadding(dp(14),dp(12),dp(14),dp(12));setContentView(root);
  root.setOnApplyWindowInsetsListener((v,in)->{android.graphics.Insets bars=in.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());v.setPadding(dp(14)+bars.left,dp(12)+bars.top,dp(14)+bars.right,dp(12)+bars.bottom);return in;});root.requestApplyInsets();
  getWindow().setStatusBarColor(BG);getWindow().setNavigationBarColor(BG);
  TextView brand=label("SNOWCUT  /  STUDIO",23,ACCENT);brand.setTypeface(null,Typeface.BOLD);root.addView(brand);
  root.addView(label("ANDROID PREVIEW  •  LOCAL EDITING",11,MUTED));
  toolbar=new LinearLayout(this);toolbar.setOrientation(LinearLayout.HORIZONTAL);root.addView(toolbar);button(toolbar,"Video / Image",()->pick("visual"));button(toolbar,"Audio",()->pick("audio"));button(toolbar,"Title",this::title);button(toolbar,"Export",this::export);
  LinearLayout actions=new LinearLayout(this);root.addView(actions);button(actions,"Aspect",this::aspect);button(actions,"Edit layer",this::edit);button(actions,"New",this::newProject);
  LinearLayout editing=new LinearLayout(this);root.addView(editing);button(editing,"Undo",()->restore(false));button(editing,"Redo",()->restore(true));button(editing,"Split",this::split);button(editing,"Review",()->export(true));
  preview=new ImageView(this);preview.setBackgroundColor(Color.BLACK);preview.setScaleType(ImageView.ScaleType.FIT_CENTER);root.addView(preview,new LinearLayout.LayoutParams(-1,dp(Math.max(100,Math.min(230,getResources().getConfiguration().screenHeightDp*.30f)))));
  LinearLayout ruler=new LinearLayout(this);ruler.setGravity(Gravity.CENTER_VERTICAL);root.addView(ruler);time=label("0.00 / 0.00 s",12,MUTED);ruler.addView(time);scrub=new SeekBar(this);ruler.addView(scrub,new LinearLayout.LayoutParams(0,dp(45),1));
  scrub.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener(){public void onProgressChanged(SeekBar s,int n,boolean user){if(user){playhead=n;clock();}}public void onStartTrackingTouch(SeekBar s){}public void onStopTrackingTouch(SeekBar s){refreshPreview();}});
  root.addView(label("MULTILAYER TIMELINE   •   TAP TO SELECT",12,ACCENT));
  ScrollView sc=new ScrollView(this);tracks=new LinearLayout(this);tracks.setOrientation(LinearLayout.VERTICAL);sc.addView(tracks);root.addView(sc,new LinearLayout.LayoutParams(-1,0,1));
  status=label("Ready • 720p / 24 fps • offline",12,MUTED);root.addView(status);
  refresh();
 }
 private TextView label(String s,int size,int color){TextView t=new TextView(this);t.setText(s);t.setTextColor(color);t.setTextSize(size);return t;}
 private void button(LinearLayout row,String s,Runnable r){Button b=new Button(this);b.setText(s);b.setTextSize(11);b.setAllCaps(false);b.setTextColor(TEXT);b.setBackgroundTintList(android.content.res.ColorStateList.valueOf(PANEL));row.addView(b,new LinearLayout.LayoutParams(0,dp(48),1));b.setOnClickListener(v->{if(!exporting)r.run();else toast("Export in progress");});}
 private void toast(String s){Toast.makeText(this,s,Toast.LENGTH_LONG).show();}
 private void clock(){time.setText(String.format(Locale.US,"%.2f / %.2f s",playhead/1000.,project.duration()/1000.));}
 private void save(){try{if(!getPreferences(0).edit().putString("project",project.encode()).commit())toast("Could not save project");}catch(Exception e){toast("Save failed: "+e.getMessage());}}
 private void checkpoint(){try{history.record(project.encode());}catch(Exception e){throw new IllegalStateException(e);}}
 private void restore(boolean redo){try{String next=redo?history.redo(project.encode()):history.undo(project.encode());if(next==null){toast(redo?"Nothing to redo":"Nothing to undo");return;}project=Project.decode(next);selected=-1;refresh();}catch(Exception e){toast("History: "+e.getMessage());}}
 private void split(){if(selected<0||selected>=project.layers.size()){toast("Select a layer");return;}if(project.layers.size()>=Timeline.MAX_LAYERS){toast("Layer limit reached");return;}Project.Layer l=project.layers.get(selected);long at=playhead-l.start;try{Timeline.split(l.duration,at);Project.Layer right=Project.Layer.read(l.json());right.start=playhead;right.duration=l.duration-at;if(l.type.equals("video")||l.type.equals("audio"))right.offset+=at;checkpoint();l.duration=at;project.layers.add(selected+1,right);selected++;refresh();}catch(Exception e){toast("Split: "+e.getMessage());}}
 private void refresh(){long total=project.duration();playhead=Math.min(playhead,Math.max(0,total-1));scrub.setMax((int)Math.max(1,total-1));scrub.setProgress((int)playhead);clock();tracks.removeAllViews();
  if(project.layers.isEmpty())tracks.addView(label("Import a clip or add a title to start.",14,MUTED));
  for(int i=project.layers.size()-1;i>=0;i--){final int index=i;Project.Layer l=project.layers.get(i);LinearLayout row=new LinearLayout(this);row.setOrientation(LinearLayout.VERTICAL);row.setPadding(dp(10),dp(8),dp(10),dp(8));GradientDrawable bg=new GradientDrawable();bg.setColor(PANEL);bg.setCornerRadius(dp(8));bg.setStroke(dp(1),i==selected?ACCENT:0xff263449);row.setBackground(bg);
   LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.bottomMargin=dp(5);tracks.addView(row,lp);
   row.addView(label(l.type.toUpperCase(Locale.US)+"  •  "+l.name,13,TEXT));row.addView(label(String.format(Locale.US,"%.2fs  +  %.2fs",l.start/1000.,l.duration/1000.),11,MUTED));
   View bar=new View(this){protected void onDraw(android.graphics.Canvas c){super.onDraw(c);android.graphics.Paint p=new android.graphics.Paint(3);p.setColor(0xff0e1520);c.drawRoundRect(0,0,getWidth(),getHeight(),5,5,p);p.setColor(l.type.equals("audio")?0xffaa83ff:l.type.equals("title")?0xffffca70:ACCENT);float d=Math.max(1,project.duration());c.drawRoundRect(getWidth()*l.start/d,0,getWidth()*(l.start+l.duration)/d,getHeight(),5,5,p);}};
   row.addView(bar,new LinearLayout.LayoutParams(-1,dp(12)));row.setOnClickListener(v->{selected=index;refresh();});row.setOnLongClickListener(v->{selected=index;edit();return true;});
  }save();refreshPreview();
 }
 private void refreshPreview(){if(exporting)return;final int g=++previewGeneration;final long t=playhead;final String json;try{json=project.encode();}catch(Exception e){return;}
  worker.execute(()->{if(g!=previewGeneration)return;try{Project copy=Project.decode(json);int w=copy.width()/2,h=copy.height()/2;Bitmap b;try(Compositor c=new Compositor(this,copy,w,h)){b=c.render(t,null);}
   handler.post(()->{if(g!=previewGeneration||isDestroyed()){b.recycle();return;}preview.setImageBitmap(b);if(shown!=null)shown.recycle();shown=b;status.setText("Ready • local preview frame");});
  }catch(Exception e){handler.post(()->{if(g==previewGeneration)status.setText("Preview: "+e.getMessage());});}});
 }
 private void pick(String type){if(project.layers.size()>=Timeline.MAX_LAYERS){toast("Preview supports 16 layers");return;}Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT);i.addCategory(Intent.CATEGORY_OPENABLE);i.setType(type.equals("audio")?"audio/*":"*/*");if(!type.equals("audio"))i.putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"video/*","image/*"});i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);startActivityForResult(i,10);}
 @Override protected void onActivityResult(int request,int result,Intent data){super.onActivityResult(request,result,data);if(request!=10||result!=RESULT_OK||data==null||data.getData()==null)return;Uri u=data.getData();try{getContentResolver().takePersistableUriPermission(u,Intent.FLAG_GRANT_READ_URI_PERMISSION);String mime=getContentResolver().getType(u);if(mime==null)throw new IOException("Unknown media format");String type=mime.startsWith("video/")?"video":mime.startsWith("audio/")?"audio":mime.startsWith("image/")?"image":"";if(type.isEmpty())throw new IOException("Unsupported media type");
  String name="Media";try(Cursor c=getContentResolver().query(u,new String[]{OpenableColumns.DISPLAY_NAME},null,null,null)){if(c!=null&&c.moveToFirst())name=c.getString(0);}
  Project.Layer l=new Project.Layer(type,name);l.uri=u.toString();l.start=Math.min(playhead,Timeline.MAX_MS-1);
  if(!type.equals("image")){try(MediaMetadataRetriever r=new MediaMetadataRetriever()){r.setDataSource(this,u);String d=r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);if(d==null||Long.parseLong(d)<=0)throw new IOException("Media duration unknown");l.duration=Long.parseLong(d);l.sourceDuration=l.duration;}}
  l.duration=Math.min(l.duration,Timeline.MAX_MS-l.start);checkpoint();project.layers.add(l);selected=project.layers.size()-1;refresh();
 }catch(Exception e){toast("Import failed: "+e.getMessage());}}
 private void title(){if(project.layers.size()>=Timeline.MAX_LAYERS){toast("Layer limit reached");return;}EditText input=new EditText(this);input.setHint("Your title");new AlertDialog.Builder(this).setTitle("Add title").setView(input).setNegativeButton("Cancel",null).setPositiveButton("Add",(d,w)->{String text=input.getText().toString().trim();if(text.isEmpty())return;Project.Layer l=new Project.Layer("title","Title");l.text=text;l.start=Math.min(playhead,Timeline.MAX_MS-1);l.duration=Math.min(3000,Timeline.MAX_MS-l.start);l.y=.8f;checkpoint();project.layers.add(l);selected=project.layers.size()-1;refresh();}).show();}
 private void aspect(){String[] options={"16:9","9:16","1:1"};new AlertDialog.Builder(this).setTitle("Canvas aspect").setItems(options,(d,n)->{checkpoint();project.aspect=options[n];refresh();}).show();}
 private void newProject(){new AlertDialog.Builder(this).setTitle("Clear current project?").setMessage("The current local draft will be replaced. Exported videos are not deleted.").setNegativeButton("Cancel",null).setPositiveButton("New",(d,w)->{checkpoint();project=new Project();selected=-1;playhead=0;refresh();}).show();}
 private EditText field(LinearLayout layout,String name,String value){layout.addView(label(name,12,MUTED));EditText e=new EditText(this);e.setText(value);e.setSingleLine(true);layout.addView(e);return e;}
 private void edit(){if(selected<0||selected>=project.layers.size()){toast("Select a layer");return;}final int index=selected;Project.Layer l=project.layers.get(index);LinearLayout form=new LinearLayout(this);form.setOrientation(LinearLayout.VERTICAL);form.setPadding(dp(20),dp(10),dp(20),dp(10));
  EditText st=field(form,"Start (seconds)",String.valueOf(l.start/1000.)),du=field(form,"Duration (seconds)",String.valueOf(l.duration/1000.)),off=field(form,"Source offset (seconds)",String.valueOf(l.offset/1000.)),x=field(form,"Horizontal position (0–1)",String.valueOf(l.x)),y=field(form,"Vertical position (0–1)",String.valueOf(l.y)),scale=field(form,"Scale (0.1–2)",String.valueOf(l.scale)),op=field(form,"Opacity (0–1)",String.valueOf(l.opacity)),vol=field(form,"Volume (0–2)",String.valueOf(l.volume)),txt=l.type.equals("title")?field(form,"Title text",l.text):null;
  Spinner animation=new Spinner(this);String[] anims={"none","fade","rise","typewriter"};if(txt!=null){form.addView(label("Title animation",12,MUTED));animation.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,anims));animation.setSelection(Math.max(0,Arrays.asList(anims).indexOf(l.animation)));form.addView(animation);}
  LinearLayout order=new LinearLayout(this);form.addView(order);button(order,"Move up",()->move(l,1));button(order,"Move down",()->move(l,-1));
  ScrollView s=new ScrollView(this);s.addView(form);AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Edit "+l.name).setView(s).setNegativeButton("Cancel",null).setNeutralButton("Delete",(d,w)->{checkpoint();project.layers.remove(l);selected=-1;refresh();}).setPositiveButton("Apply",null).create();
  dialog.setOnShowListener(v->dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(b->{try{long a=seconds(st),duration=seconds(du),o=seconds(off);Timeline.end(a,duration);if(o<0||o>86_400_000)throw new IllegalArgumentException("Invalid source offset");if(l.type.equals("video")||l.type.equals("audio")){long source=l.sourceDuration;if(source<=0){try(MediaMetadataRetriever r=new MediaMetadataRetriever()){r.setDataSource(this,Uri.parse(l.uri));source=Long.parseLong(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));}}Timeline.sourceRange(o,duration,source);l.sourceDuration=source;}else o=0;
   float xx=number(x,0,1),yy=number(y,0,1),ss=number(scale,.1f,2),oo=number(op,0,1),vv=number(vol,0,2);checkpoint();l.start=a;l.duration=duration;l.offset=o;l.x=xx;l.y=yy;l.scale=ss;l.opacity=oo;l.volume=vv;if(txt!=null){l.text=txt.getText().toString();l.animation=anims[animation.getSelectedItemPosition()];}dialog.dismiss();refresh();
  }catch(Exception e){toast("Invalid settings: "+e.getMessage());}}));dialog.show();
 }
 private void move(Project.Layer layer,int delta){int i=project.layers.indexOf(layer),j=i+delta;if(i<0||j<0||j>=project.layers.size())return;checkpoint();Collections.swap(project.layers,i,j);selected=j;refresh();}
 private long seconds(EditText e){double n=Double.parseDouble(e.getText().toString());if(!Double.isFinite(n)||n<0||n>86400)throw new IllegalArgumentException("Invalid time");return Math.round(n*1000);}
 private float number(EditText e,float min,float max){return Timeline.clamp(Float.parseFloat(e.getText().toString()),min,max);}
 private void export(){export(false);}
 private void export(boolean review){if(project.layers.isEmpty()){toast("Add media or a title first");return;}final Project copy;try{copy=Project.decode(project.encode());}catch(Exception e){toast(e.getMessage());return;}exporting=true;++previewGeneration;cancel=new AtomicBoolean();ProgressDialog d=new ProgressDialog(this);d.setTitle("Rendering MP4 offline");d.setMessage("Keep SnowCut open. Preview exports may be slow.");d.setProgressStyle(ProgressDialog.STYLE_HORIZONTAL);d.setMax(100);d.setCancelable(false);d.setButton(DialogInterface.BUTTON_NEGATIVE,"Cancel",(a,b)->cancel.set(true));d.show();d.getButton(DialogInterface.BUTTON_NEGATIVE).setOnClickListener(v->{cancel.set(true);d.setMessage("Cancelling…");});
  worker.execute(()->{File f=null;try{f=new Exporter(this,copy,cancel,n->handler.post(()->{if(!isDestroyed())d.setProgress(n);})).run();if(cancel.get())throw new IOException("Cancelled");if(review){final File rendered=f;f=null;handler.post(()->{if(isDestroyed()){rendered.delete();return;}d.dismiss();exporting=false;openReview(rendered);});return;}Uri uri=publish(f);handler.post(()->{if(isDestroyed())return;d.dismiss();exporting=false;status.setText("Export saved to Movies/SnowCut");new AlertDialog.Builder(this).setTitle("Export complete").setMessage("Saved locally in Movies/SnowCut.").setPositiveButton("Share",(a,b)->{Intent i=new Intent(Intent.ACTION_SEND);i.setType("video/mp4");i.putExtra(Intent.EXTRA_STREAM,uri);i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);startActivity(Intent.createChooser(i,"Share video"));}).setNegativeButton("Close",null).show();});
   }catch(Exception e){handler.post(()->{if(isDestroyed())return;d.dismiss();exporting=false;status.setText("Export stopped");toast("Export: "+e.getMessage());});}finally{if(f!=null)f.delete();}});
 }
 private void openReview(File f){if(reviewFile!=null)reviewFile.delete();reviewFile=f;VideoView player=new VideoView(this);player.setVideoURI(Uri.fromFile(f));MediaController controls=new MediaController(this);controls.setAnchorView(player);player.setMediaController(controls);AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Rendered review • video + audio").setView(player).setPositiveButton("Close",null).create();dialog.setOnDismissListener(v->{player.stopPlayback();f.delete();if(reviewFile==f)reviewFile=null;});player.setOnPreparedListener(mp->player.start());player.setOnErrorListener((mp,what,extra)->{toast("Review playback failed");dialog.dismiss();return true;});dialog.show();player.requestFocus();}
 private Uri publish(File f)throws IOException{ContentValues v=new ContentValues();v.put(MediaStore.Video.Media.DISPLAY_NAME,"SnowCut-"+System.currentTimeMillis()+".mp4");v.put(MediaStore.Video.Media.MIME_TYPE,"video/mp4");v.put(MediaStore.Video.Media.RELATIVE_PATH,"Movies/SnowCut");v.put(MediaStore.Video.Media.IS_PENDING,1);Uri u=getContentResolver().insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI,v);if(u==null)throw new IOException("Cannot create output");
  boolean ok=false;try{try(InputStream in=new FileInputStream(f);OutputStream out=getContentResolver().openOutputStream(u)){if(out==null)throw new IOException("Cannot open output");byte[] b=new byte[65536];for(int n;(n=in.read(b))!=-1;){if(cancel.get())throw new IOException("Cancelled");out.write(b,0,n);}}ContentValues done=new ContentValues();done.put(MediaStore.Video.Media.IS_PENDING,0);if(getContentResolver().update(u,done,null,null)!=1)throw new IOException("Cannot finalize output");ok=true;return u;}finally{if(!ok)getContentResolver().delete(u,null,null);}
 }
 @Override public void onDestroy(){if(cancel!=null)cancel.set(true);if(reviewFile!=null)reviewFile.delete();++previewGeneration;worker.shutdownNow();if(shown!=null){preview.setImageDrawable(null);shown.recycle();shown=null;}super.onDestroy();}
}

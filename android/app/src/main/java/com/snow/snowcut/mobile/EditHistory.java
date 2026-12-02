package com.snow.snowcut.mobile;
import java.util.ArrayDeque;
final class EditHistory {
 private final int limit;private final ArrayDeque<String> undo=new ArrayDeque<>(),redo=new ArrayDeque<>();
 EditHistory(int limit){if(limit<1)throw new IllegalArgumentException();this.limit=limit;}
 private void push(ArrayDeque<String> q,String s){q.addLast(s);while(q.size()>limit)q.removeFirst();}
 void record(String previous){if(undo.isEmpty()||!undo.peekLast().equals(previous))push(undo,previous);redo.clear();}
 String undo(String current){if(undo.isEmpty())return null;push(redo,current);return undo.removeLast();}
 String redo(String current){if(redo.isEmpty())return null;push(undo,current);return redo.removeLast();}
}

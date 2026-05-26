//+------------------------------------------------------------------+
//| OBFVGBridgeEA.mq5                                             |
//| XAUUSD OB/FVG Sweep Auto Engine V1 Bridge                     |
//| Polls Netlify, receives scanner-defined BUY STOP / SELL STOP,    |
//| places pending orders with scanner entry, SL and TP1.             |
//+------------------------------------------------------------------+
#property strict
#property version   "1.00"
#property description "OB/FVG Sweep Auto Engine bridge. Uses scanner-defined pending stop orders only."

#include <Trade/Trade.mqh>
CTrade trade;

input string BridgeBaseUrl      = "https://your-ob-fvg-engine.netlify.app";
input string BridgeApiToken     = "change_this_token";
input string SymbolOverride     = "";       // leave blank to use chart symbol
input int    PollSeconds        = 3;
input bool   AutoExecute        = true;
input bool   UseRiskPercent     = false;    // safest default for demo testing: fixed 0.01
input double RiskPercent        = 3.0;
input double FixedLot           = 0.01;
input int    MaxSpreadPoints    = 0;       // 0 = disabled; user controls spread manually
input int    SlippagePoints     = 50;
input int    PendingExpiryMinutes = 120;
input long   MagicNumber        = 270528;
input bool   OneActiveBridgeTrade = true;
input bool   PlayAlertSound     = true;
input int    PanelX             = 18;
input int    PanelY             = 28;

string currentId="";
string currentSymbol="";
string currentSide="";
string currentOrderType="";
double currentRR=0.8;
double currentEntry=0,currentSL=0,currentTP=0,currentLot=0.01;
int currentExpiryMinutes=120;
long currentMagic=270528;
bool hasIdea=false;
bool dashboardAuto=false;
string lastMessage="Starting...";
string activeBridgeId="";
ulong activeOrderTicket=0;
ulong activePositionId=0;
string activeSymbol="";

string P_BG="AB_PANEL_BG";
string P_TITLE="AB_TITLE";
string P_STATUS="AB_STATUS";
string P_LINE1="AB_LINE1";
string P_LINE2="AB_LINE2";
string P_LINE3="AB_LINE3";
string P_LINE4="AB_LINE4";
string P_LINE5="AB_LINE5";
string BTN_REJECT="AB_REJECT";
string BTN_CLEAR="AB_CLEAR";

string ActiveSymbol(){ return (SymbolOverride=="" ? _Symbol : SymbolOverride); }
string BoolText(bool v){ return v ? "ON" : "OFF"; }

double ClampRR(double rr){ if(rr<0.3) rr=0.3; if(rr>5.0) rr=5.0; return NormalizeDouble(rr,2); }

string ExtractString(string src,string key){
   string pat="\""+key+"\":";
   int p=StringFind(src,pat); if(p<0) return "";
   p += StringLen(pat);
   while(p<StringLen(src)){
      ushort c=StringGetCharacter(src,p);
      if(c!=' ' && c!='\t' && c!='\n' && c!='\r') break;
      p++;
   }
   if(p>=StringLen(src)) return "";
   if(StringGetCharacter(src,p)=='\"'){
      p++; int e=StringFind(src,"\"",p); if(e<0) return "";
      return StringSubstr(src,p,e-p);
   }
   int e=p;
   while(e<StringLen(src)){
      ushort c=StringGetCharacter(src,e);
      if(c==',' || c=='}' || c=='\n' || c=='\r') break;
      e++;
   }
   string out=StringSubstr(src,p,e-p);
   StringTrimLeft(out); StringTrimRight(out);
   return out;
}

double ExtractDouble(string src,string key){ string s=ExtractString(src,key); return StringToDouble(s); }
bool ExtractBool(string src,string key){ string s=ExtractString(src,key); StringToLower(s); return (s=="true" || s=="1"); }

string UrlEncode(string s){
   string r="";
   for(int i=0;i<StringLen(s);i++){
      ushort c=StringGetCharacter(s,i);
      if((c>='A'&&c<='Z')||(c>='a'&&c<='z')||(c>='0'&&c<='9')||c=='-'||c=='_'||c=='.') r+=ShortToString(c);
      else r += "%20";
   }
   return r;
}

bool HttpGet(string url,string &response){
   char data[]; ArrayResize(data,0);
   char result[];
   string headers="X-Bridge-Token: "+BridgeApiToken+"\r\n";
   string resultHeaders="";
   ResetLastError();
   int code=WebRequest("GET",url,headers,10000,data,result,resultHeaders);
   if(code<0){
      lastMessage="WebRequest blocked. Add Netlify URL in MT5 Options.";
      Print("WebRequest GET failed. Error ",GetLastError(),". Add URL in Tools > Options > Expert Advisors > Allow WebRequest.");
      return false;
   }
   response=CharArrayToString(result,0,-1,CP_UTF8);
   if(code<200 || code>=300){ lastMessage="HTTP error "+IntegerToString(code); Print("GET HTTP ",code," response: ",response); return false; }
   return true;
}

bool HttpPost(string path,string body,string &response){
   string url=BridgeBaseUrl+path;
   char data[];
   int n=StringToCharArray(body,data,0,WHOLE_ARRAY,CP_UTF8);
   // MQL5 includes a trailing null byte with WHOLE_ARRAY.
   // Netlify/Node JSON.parse can reject that, causing POST HTTP 500.
   if(n>0) ArrayResize(data,n-1);
   char result[];
   string headers="Content-Type: application/json\r\nX-Bridge-Token: "+BridgeApiToken+"\r\n";
   string resultHeaders="";
   ResetLastError();
   int code=WebRequest("POST",url,headers,10000,data,result,resultHeaders);
   if(code<0){ lastMessage="POST blocked"; Print("WebRequest POST failed. Error ",GetLastError()); return false; }
   response=CharArrayToString(result,0,-1,CP_UTF8);
   if(code<200 || code>=300){ lastMessage="POST HTTP "+IntegerToString(code); Print("POST HTTP ",code," response: ",response); return false; }
   Print("POST OK ",path," response: ",response);
   return true;
}

void Label(string name,string text,int x,int y,int fs,color col,bool bold=false){
   if(ObjectFind(0,name)<0) ObjectCreate(0,name,OBJ_LABEL,0,0,0);
   ObjectSetInteger(0,name,OBJPROP_CORNER,CORNER_LEFT_UPPER);
   ObjectSetInteger(0,name,OBJPROP_XDISTANCE,x);
   ObjectSetInteger(0,name,OBJPROP_YDISTANCE,y);
   ObjectSetInteger(0,name,OBJPROP_FONTSIZE,fs);
   ObjectSetInteger(0,name,OBJPROP_COLOR,col);
   ObjectSetString(0,name,OBJPROP_FONT,bold ? "Arial Bold" : "Arial");
   ObjectSetString(0,name,OBJPROP_TEXT,text);
}

void Button(string name,string text,int x,int y,int w,int h,color bg){
   if(ObjectFind(0,name)<0) ObjectCreate(0,name,OBJ_BUTTON,0,0,0);
   ObjectSetInteger(0,name,OBJPROP_CORNER,CORNER_LEFT_UPPER);
   ObjectSetInteger(0,name,OBJPROP_XDISTANCE,x);
   ObjectSetInteger(0,name,OBJPROP_YDISTANCE,y);
   ObjectSetInteger(0,name,OBJPROP_XSIZE,w);
   ObjectSetInteger(0,name,OBJPROP_YSIZE,h);
   ObjectSetInteger(0,name,OBJPROP_BGCOLOR,bg);
   ObjectSetInteger(0,name,OBJPROP_COLOR,clrWhite);
   ObjectSetInteger(0,name,OBJPROP_FONTSIZE,11);
   ObjectSetString(0,name,OBJPROP_FONT,"Arial Bold");
   ObjectSetString(0,name,OBJPROP_TEXT,text);
}

void DrawPanel(){
   if(ObjectFind(0,P_BG)<0) ObjectCreate(0,P_BG,OBJ_RECTANGLE_LABEL,0,0,0);
   ObjectSetInteger(0,P_BG,OBJPROP_CORNER,CORNER_LEFT_UPPER);
   ObjectSetInteger(0,P_BG,OBJPROP_XDISTANCE,PanelX);
   ObjectSetInteger(0,P_BG,OBJPROP_YDISTANCE,PanelY);
   ObjectSetInteger(0,P_BG,OBJPROP_XSIZE,470);
   ObjectSetInteger(0,P_BG,OBJPROP_YSIZE,282);
   ObjectSetInteger(0,P_BG,OBJPROP_BGCOLOR,clrBlack);
   ObjectSetInteger(0,P_BG,OBJPROP_BORDER_COLOR,clrDimGray);

   int x=PanelX+18, y=PanelY+14;
   Label(P_TITLE,"XAUUSD OB/FVG SWEEP AUTO ENGINE",x,y,14,clrWhite,true);
   string autoTxt = "Dashboard Auto: "+BoolText(dashboardAuto)+"  |  EA Auto: "+BoolText(AutoExecute);
   color autoCol = (dashboardAuto && AutoExecute) ? clrLimeGreen : clrTomato;
   Label(P_STATUS,autoTxt,x,y+30,11,autoCol,true);

   if(hasIdea){
      color sideCol = currentSide=="BUY" ? clrLimeGreen : clrTomato;
      Label(P_LINE1,"PENDING STOP TRADE IDEA",x,y+62,13,sideCol,true);
      Label(P_LINE2,"Symbol: "+currentSymbol+"   Side: "+currentSide+"   Order: "+currentOrderType,x,y+90,10,clrWhite,true);
      Label(P_LINE3,"Entry: "+DoubleToString(currentEntry,2)+"  SL: "+DoubleToString(currentSL,2)+"  TP: "+DoubleToString(currentTP,2)+"  Lot: "+DoubleToString(currentLot,2),x,y+116,10,clrAqua,false);
      Label(P_LINE4,"OB/FVG V1 uses pending stops only. No market entries.",x,y+142,10,clrSilver,false);
      Label(P_LINE5,lastMessage,x,y+166,10,clrKhaki,false);
   } else {
      Label(P_LINE1,"NO ACTIVE IDEA",x,y+62,13,clrSilver,true);
      Label(P_LINE2,"Polling every "+IntegerToString(PollSeconds)+"s on "+ActiveSymbol(),x,y+90,11,clrWhite,false);
      Label(P_LINE3,"Waiting for OB/FVG sweep pending-stop idea.",x,y+116,11,clrAqua,false);
      Label(P_LINE4,"H4/H1 bias + sweep + FVG + OB + structural SL.",x,y+142,10,clrSilver,false);
      Label(P_LINE5,lastMessage,x,y+166,10,clrKhaki,false);
   }

   Button(BTN_REJECT,"BLOCK IDEA",PanelX+18,PanelY+232,210,36,clrFireBrick);
   Button(BTN_CLEAR,"CLEAR PANEL",PanelX+242,PanelY+232,210,36,clrSlateGray);
   ChartRedraw();
}

void ClearIdea(){ hasIdea=false; currentId=""; currentSymbol=""; currentSide=""; currentOrderType=""; currentEntry=0; currentSL=0; currentTP=0; currentLot=FixedLot; currentExpiryMinutes=PendingExpiryMinutes; currentMagic=MagicNumber; DrawPanel(); }

bool HasActiveBridgeExposure(string sym){
   if(activeBridgeId!="") return true;
   for(int i=PositionsTotal()-1;i>=0;i--){
      ulong ticket=PositionGetTicket(i);
      if(PositionSelectByTicket(ticket)){
         if(PositionGetString(POSITION_SYMBOL)==sym && PositionGetInteger(POSITION_MAGIC)==MagicNumber) return true;
      }
   }
   for(int i=OrdersTotal()-1;i>=0;i--){
      ulong ticket=OrderGetTicket(i);
      if(OrderSelect(ticket)){
         if(OrderGetString(ORDER_SYMBOL)==sym && OrderGetInteger(ORDER_MAGIC)==MagicNumber) return true;
      }
   }
   return false;
}

double CalcRiskLot(string sym,double sl,double entry){
   if(!UseRiskPercent) return FixedLot;
   double balance=AccountInfoDouble(ACCOUNT_BALANCE);
   double riskMoney=balance*(RiskPercent/100.0);
   double tickValue=SymbolInfoDouble(sym,SYMBOL_TRADE_TICK_VALUE);
   double tickSize=SymbolInfoDouble(sym,SYMBOL_TRADE_TICK_SIZE);
   double lotStep=SymbolInfoDouble(sym,SYMBOL_VOLUME_STEP);
   double minLot=SymbolInfoDouble(sym,SYMBOL_VOLUME_MIN);
   double maxLot=SymbolInfoDouble(sym,SYMBOL_VOLUME_MAX);
   double dist=MathAbs(entry-sl);
   if(dist<=0 || tickValue<=0 || tickSize<=0) return FixedLot;
   double riskPerLot=(dist/tickSize)*tickValue;
   if(riskPerLot<=0) return FixedLot;
   double lots=riskMoney/riskPerLot;
   lots=MathFloor(lots/lotStep)*lotStep;
   lots=MathMax(minLot,MathMin(maxLot,lots));
   return NormalizeDouble(lots,2);
}

bool SpreadOk(string sym){
   long spread=SymbolInfoInteger(sym,SYMBOL_SPREAD);
   if(MaxSpreadPoints<=0) return true;
   if(spread>MaxSpreadPoints){ lastMessage="Blocked: spread "+IntegerToString((int)spread)+" > "+IntegerToString(MaxSpreadPoints); Alert(lastMessage); DrawPanel(); return false; }
   return true;
}

bool PendingStopPriceValid(string sym,string side,double entry){
   MqlTick tick; if(!SymbolInfoTick(sym,tick)) return false;
   int stops=(int)SymbolInfoInteger(sym,SYMBOL_TRADE_STOPS_LEVEL);
   double point=SymbolInfoDouble(sym,SYMBOL_POINT);
   double minDist=stops*point;
   if(side=="BUY" && entry <= tick.ask + minDist){ lastMessage="BUY STOP too close/below Ask."; return false; }
   if(side=="SELL" && entry >= tick.bid - minDist){ lastMessage="SELL STOP too close/above Bid."; return false; }
   return true;
}

void SendAction(string action,string extra=""){
   if(currentId=="") return;
   string body="{\"id\":\""+currentId+"\",\"action\":\""+action+"\""+extra+"}";
   string response="";
   HttpPost("/.netlify/functions/mt5-action",body,response);
}

void PlacePendingOrder(){
   if(!hasIdea) return;
   if(!AutoExecute || !dashboardAuto){ lastMessage="Idea waiting. Auto is OFF."; DrawPanel(); return; }

   string sym=currentSymbol; if(sym=="") sym=ActiveSymbol();
   if(!SymbolSelect(sym,true)){ lastMessage="Cannot select symbol "+sym; DrawPanel(); return; }
   if(OneActiveBridgeTrade && HasActiveBridgeExposure(sym)){ lastMessage="Blocked: active bridge trade/order already exists."; Alert(lastMessage); DrawPanel(); return; }
   if(!SpreadOk(sym)) return;
   if(currentEntry<=0 || currentSL<=0 || currentTP<=0){ lastMessage="Invalid scanner entry/SL/TP."; DrawPanel(); return; }
   if(!PendingStopPriceValid(sym,currentSide,currentEntry)){ Alert(lastMessage); DrawPanel(); return; }

   int digits=(int)SymbolInfoInteger(sym,SYMBOL_DIGITS);
   currentEntry=NormalizeDouble(currentEntry,digits); currentSL=NormalizeDouble(currentSL,digits); currentTP=NormalizeDouble(currentTP,digits);
   double lots=(currentLot>0 ? currentLot : CalcRiskLot(sym,currentSL,currentEntry));
   double minLot=SymbolInfoDouble(sym,SYMBOL_VOLUME_MIN);
   double maxLot=SymbolInfoDouble(sym,SYMBOL_VOLUME_MAX);
   double step=SymbolInfoDouble(sym,SYMBOL_VOLUME_STEP);
   lots=MathMax(minLot,MathMin(maxLot,lots));
   if(step>0) lots=MathFloor(lots/step)*step;
   lots=NormalizeDouble(lots,2);
   int expMins=(currentExpiryMinutes>0 ? currentExpiryMinutes : PendingExpiryMinutes);
   datetime expiry=TimeCurrent()+(expMins*60);

   trade.SetExpertMagicNumber(currentMagic>0 ? currentMagic : MagicNumber);
   trade.SetDeviationInPoints(SlippagePoints);
   lastMessage="Placing pending stop order..."; DrawPanel();
   SendAction("ACCEPTED");
   SendAction("EXECUTING");

   bool ok=false;
   if(currentSide=="BUY") ok=trade.BuyStop(lots,currentEntry,sym,currentSL,currentTP,ORDER_TIME_SPECIFIED,expiry,"OBFVG "+currentId);
   if(currentSide=="SELL") ok=trade.SellStop(lots,currentEntry,sym,currentSL,currentTP,ORDER_TIME_SPECIFIED,expiry,"OBFVG "+currentId);

   if(ok){
      ulong ticket=trade.ResultOrder();
      activeBridgeId=currentId; activeOrderTicket=ticket; activePositionId=0; activeSymbol=sym;
      string extra=",\"ticket\":\""+(string)ticket+"\",\"executed_price\":"+DoubleToString(currentEntry,digits)+",\"executed_lot\":"+DoubleToString(lots,2);
      SendAction("ORDER_PLACED",extra);
      lastMessage="PENDING ORDER PLACED ticket "+(string)ticket+" lots "+DoubleToString(lots,2);
      if(PlayAlertSound){ Alert("OB/FVG pending order placed: ",sym," ",currentSide); PlaySound("ok.wav"); }
      ClearIdea();
   } else {
      string err=trade.ResultRetcodeDescription();
      string extra=",\"error_message\":\""+err+"\"";
      SendAction("ERROR",extra);
      lastMessage="FAILED: "+err;
      Alert("OB/FVG bridge failed: ",err);
      DrawPanel();
   }
}

void RejectTrade(){ if(!hasIdea){ lastMessage="No active idea to reject."; DrawPanel(); return; } SendAction("REJECTED"); lastMessage="Idea rejected."; Alert("Bridge idea rejected."); ClearIdea(); }

bool PositionStillOpenById(ulong positionId){
   if(positionId==0) return false;
   for(int i=PositionsTotal()-1;i>=0;i--){
      ulong ticket=PositionGetTicket(i);
      if(PositionSelectByTicket(ticket)){
         ulong ident=(ulong)PositionGetInteger(POSITION_IDENTIFIER);
         if(ident==positionId) return true;
      }
   }
   return false;
}

ulong FindPositionIdFromOrder(ulong orderTicket){
   datetime to=TimeCurrent(); datetime from=to-(14*24*60*60);
   if(!HistorySelect(from,to)) return 0;
   for(int i=HistoryDealsTotal()-1;i>=0;i--){
      ulong dealTicket=HistoryDealGetTicket(i);
      if(dealTicket==0) continue;
      ulong order=(ulong)HistoryDealGetInteger(dealTicket,DEAL_ORDER);
      if(order!=orderTicket) continue;
      long entry=HistoryDealGetInteger(dealTicket,DEAL_ENTRY);
      if(entry==DEAL_ENTRY_IN){ return (ulong)HistoryDealGetInteger(dealTicket,DEAL_POSITION_ID); }
   }
   return 0;
}

bool PendingOrderStillOpen(ulong orderTicket){
   if(orderTicket==0) return false;
   if(OrderSelect(orderTicket)) return true;
   return false;
}

void TrackBridgeLifecycle(){
   if(activeBridgeId=="") return;
   string oldId=currentId; currentId=activeBridgeId;

   if(activePositionId==0 && activeOrderTicket>0){
      if(PendingOrderStillOpen(activeOrderTicket)) { currentId=oldId; return; }
      ulong pid=FindPositionIdFromOrder(activeOrderTicket);
      if(pid>0){
         activePositionId=pid;
         string extra=",\"ticket\":\""+(string)activeOrderTicket+"\",\"position_id\":\""+(string)pid+"\"";
         SendAction("EXECUTED",extra);
         lastMessage="Pending order triggered. Position "+(string)pid;
         currentId=oldId; DrawPanel(); return;
      }
      if(HistoryOrderSelect(activeOrderTicket)){
         ENUM_ORDER_STATE st=(ENUM_ORDER_STATE)HistoryOrderGetInteger(activeOrderTicket,ORDER_STATE);
         if(st==ORDER_STATE_EXPIRED){ SendAction("EXPIRED",",\"ticket\":\""+(string)activeOrderTicket+"\""); activeBridgeId=""; activeOrderTicket=0; currentId=oldId; DrawPanel(); return; }
         if(st==ORDER_STATE_CANCELED || st==ORDER_STATE_REJECTED){ SendAction("CANCELLED",",\"ticket\":\""+(string)activeOrderTicket+"\""); activeBridgeId=""; activeOrderTicket=0; currentId=oldId; DrawPanel(); return; }
      }
      currentId=oldId; return;
   }

   if(activePositionId>0 && PositionStillOpenById(activePositionId)){ currentId=oldId; return; }

   if(activePositionId>0){
      datetime to=TimeCurrent(); datetime from=to-(14*24*60*60);
      if(!HistorySelect(from,to)){ currentId=oldId; return; }
      double profit=0.0; bool found=false;
      for(int i=HistoryDealsTotal()-1;i>=0;i--){
         ulong dealTicket=HistoryDealGetTicket(i);
         if(dealTicket==0) continue;
         ulong pid=(ulong)HistoryDealGetInteger(dealTicket,DEAL_POSITION_ID);
         if(pid!=activePositionId) continue;
         long entry=HistoryDealGetInteger(dealTicket,DEAL_ENTRY);
         if(entry==DEAL_ENTRY_OUT || entry==DEAL_ENTRY_OUT_BY){
            profit += HistoryDealGetDouble(dealTicket,DEAL_PROFIT);
            profit += HistoryDealGetDouble(dealTicket,DEAL_SWAP);
            profit += HistoryDealGetDouble(dealTicket,DEAL_COMMISSION);
            found=true;
         }
      }
      if(found){
         string action = profit>=0.0 ? "WIN" : "LOSS";
         string extra=",\"position_id\":\""+(string)activePositionId+"\",\"profit\":"+DoubleToString(profit,2);
         SendAction(action,extra);
         lastMessage="Closed trade logged: "+action+" profit "+DoubleToString(profit,2);
         if(PlayAlertSound) Alert("OB/FVG ",action," logged. Profit: ",DoubleToString(profit,2));
         activeBridgeId=""; activeOrderTicket=0; activePositionId=0; activeSymbol="";
         DrawPanel();
      }
   }
   currentId=oldId;
}

void PollBridge(){
   string url=BridgeBaseUrl+"/.netlify/functions/mt5-poll?symbol="+UrlEncode(ActiveSymbol());
   string res="";
   if(!HttpGet(url,res)){ DrawPanel(); return; }

   dashboardAuto = ExtractBool(res,"auto_enabled");
   double rr = ExtractDouble(res,"rr"); if(rr>0) currentRR=ClampRR(rr);

   if(StringFind(res,"\"trade\":null")>=0){ if(!hasIdea) lastMessage="No idea. Auto "+BoolText(dashboardAuto)+"."; if(!hasIdea) DrawPanel(); return; }

   string id=ExtractString(res,"id");
   if(id=="") { DrawPanel(); return; }
   if(id==currentId && hasIdea){ DrawPanel(); return; }

   currentId=id;
   currentSymbol=ExtractString(res,"symbol");
   currentSide=ExtractString(res,"side");
   currentOrderType=ExtractString(res,"order_type");
   currentEntry=ExtractDouble(res,"entry");
   currentSL=ExtractDouble(res,"stop_loss");
   currentTP=ExtractDouble(res,"take_profit");
   currentLot=ExtractDouble(res,"lot_size"); if(currentLot<=0) currentLot=FixedLot;
   currentExpiryMinutes=(int)ExtractDouble(res,"expiry_minutes"); if(currentExpiryMinutes<=0) currentExpiryMinutes=PendingExpiryMinutes;
   long apiMagic=(long)ExtractDouble(res,"magic_number"); currentMagic=(apiMagic>0 ? apiMagic : MagicNumber);
   double ideaRR=ExtractDouble(res,"rr"); if(ideaRR>0) currentRR=ClampRR(ideaRR);
   hasIdea=true;

   lastMessage="OB/FVG idea received. Auto "+BoolText(dashboardAuto)+".";
   if(PlayAlertSound){ Alert("OB/FVG idea: ",currentSymbol," ",currentSide," pending stop"); PlaySound("alert.wav"); }
   DrawPanel();
   PlacePendingOrder();
}

int OnInit(){ EventSetTimer(MathMax(1,PollSeconds)); trade.SetExpertMagicNumber(MagicNumber); dashboardAuto=false; DrawPanel(); return(INIT_SUCCEEDED); }
void OnDeinit(const int reason){ EventKillTimer(); ObjectDelete(0,P_BG); ObjectDelete(0,P_TITLE); ObjectDelete(0,P_STATUS); ObjectDelete(0,P_LINE1); ObjectDelete(0,P_LINE2); ObjectDelete(0,P_LINE3); ObjectDelete(0,P_LINE4); ObjectDelete(0,P_LINE5); ObjectDelete(0,BTN_REJECT); ObjectDelete(0,BTN_CLEAR); Comment(""); }
void OnTimer(){ TrackBridgeLifecycle(); PollBridge(); }
void OnChartEvent(const int id,const long &lparam,const double &dparam,const string &sparam){ if(id==CHARTEVENT_OBJECT_CLICK){ if(sparam==BTN_REJECT) RejectTrade(); if(sparam==BTN_CLEAR) ClearIdea(); } }

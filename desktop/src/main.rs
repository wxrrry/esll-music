#![cfg_attr(all(windows,feature="desktop"),windows_subsystem="windows")]
#[cfg(all(windows,feature="desktop"))]
mod media;
use std::{io::{BufRead,BufReader,Read},process::{Child,Command,Stdio},time::{SystemTime,UNIX_EPOCH}};
use rusqlite::{Connection,params,OptionalExtension};
use serde_json::{Value,json};
use tiny_http::{Server,Response};

fn priority(x:&Value)->Option<f64>{
    let rank=x["rank"].as_f64()?;
    if rank<0.86 || x["access"]=="BLOCK" {return None}
    let bonus=match (x["source"].as_str()?,x["access"].as_str()){
        ("sc",Some("ALLOW"|"MONETIZE"))=>5.,
        ("yt",_) if x["video"]==true=>2.,
        ("yt",_)=>3.,
        ("sc",Some("SNIP"))=>1.,
        ("au",_)=>4.5,
        ("sc",_)=>4.,
        ("dz",_) if x["clip"].is_number()=>0.,
        _=>return None,
    };
    Some(bonus+rank)
}
fn lookup(db:&Connection,v:Value,now:i64)->rusqlite::Result<Value>{
    let Some(key)=v["key"].as_str().filter(|s|s.len()<=4096) else{return Ok(Value::Null)};
    if let Some(items)=v["items"].as_array(){
        let mut selected:Vec<_>=items.iter().filter(|x|priority(x).is_some()).collect();
        selected.sort_by(|x,y|priority(y).partial_cmp(&priority(x)).unwrap());
        selected.truncate(12);
        let ttl=if selected.is_empty(){120}else{86400};
        let result=json!({"items":selected});
        db.execute("INSERT OR REPLACE INTO matches VALUES(?,?,?)",params![key,result.to_string(),now+ttl])?;
        db.execute("DELETE FROM matches WHERE expires<=? OR rowid IN (SELECT rowid FROM matches ORDER BY rowid DESC LIMIT -1 OFFSET 2000)",[now])?;
        return Ok(result)
    }
    let raw:Option<String>=db.query_row("SELECT data FROM matches WHERE k=? AND expires>?",params![key,now],|row|row.get(0)).optional()?;
    Ok(raw.and_then(|s|serde_json::from_str(&s).ok()).unwrap_or(Value::Null))
}
fn database(path:&str)->rusqlite::Result<Connection>{
    let db=Connection::open(path)?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS matches(k TEXT PRIMARY KEY,data TEXT,expires INTEGER)")?;
    Ok(db)
}
struct Catalog(Child);
impl Drop for Catalog{fn drop(&mut self){let _=self.0.kill();let _=self.0.wait();}}
const LOCAL_DISCORD_ORIGIN:&str="http://127.0.0.1:8080";
// No executable path or command is taken from the marker. Only the fixed,
// separately provisioned per-user Discord Host is eligible to start.
fn local_discord_requested()->bool{
    if std::env::var_os("DISCORD_SERVER_URL").is_some(){return false}
    let Ok(raw)=std::fs::read_to_string("private-data/discord-desktop.json") else{return false};
    let Ok(config)=serde_json::from_str::<Value>(&raw) else{return false};
    config.as_object().is_some_and(|o|o.len()==2)&&
        config["mode"]=="local-test"&&config["origin"]==LOCAL_DISCORD_ORIGIN
}
struct LocalDiscordHost(Child);
impl Drop for LocalDiscordHost{
    fn drop(&mut self){
        // Closing the owned stdin triggers graceful shutdown in the adapter.
        drop(self.0.stdin.take());
        // server.mjs has a 10-second graceful-shutdown deadline.
        // Leave time for its own cleanup before terminating the owned child.
        let end=std::time::Instant::now()+std::time::Duration::from_secs(12);
        while std::time::Instant::now()<end{
            match self.0.try_wait(){Ok(Some(_))=>return,Err(_)=>break,_=>{}}
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        let _=self.0.kill();
        let _=self.0.wait();
    }
}
fn local_discord_ready(raw:&str)->Option<String>{
    let ready:Value=serde_json::from_str(raw).ok()?;
    if ready["type"]!="esll-local-host-ready"||ready["origin"]!=LOCAL_DISCORD_ORIGIN{return None}
    let key=ready["proofKey"].as_str()?;
    if key.len()!=64||!key.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)){return None}
    Some(key.to_owned())
}
fn launch_local_discord()->Option<(LocalDiscordHost,String)>{
    if !local_discord_requested(){return None}
    let root=std::path::PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("ESLL").join("DiscordHost");
    if !root.is_absolute(){return None}
    let app=root.join("app");
    let node=root.join("node.exe");
    let script=app.join("scripts").join("local-discord-host.mjs");
    if !node.is_file()||!script.is_file(){return None}
    let mut cmd=Command::new(node);
    #[cfg(windows)] {use std::os::windows::process::CommandExt;cmd.creation_flags(0x08000000);}
    let mut host=LocalDiscordHost(cmd.arg(script).current_dir(app).env_remove("NODE_OPTIONS").env_remove("NODE_PATH").env_remove("ESLL_LOCAL_HOST_PROOF_KEY").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?);
    let stdout=host.0.stdout.take()?;
    let (tx,rx)=std::sync::mpsc::channel();
    std::thread::spawn(move||{
        let mut line=String::new();
        // Bound both the length and lifetime of the private readiness pipe.
        let _=BufReader::new(stdout.take(1024)).read_line(&mut line);
        let _=tx.send(local_discord_ready(&line));
    });
    let key=rx.recv_timeout(std::time::Duration::from_secs(15)).ok()??;
    Some((host,key))
}
#[cfg(feature="desktop")]
fn load_window_state()->Option<(f64,f64,Option<(f64,f64)>,bool)>{
    let raw=std::fs::read_to_string("private-data/window.json").ok()?;
    let v:Value=serde_json::from_str(&raw).ok()?;
    let w=v["width"].as_f64()?.clamp(860.,4096.);
    let h=v["height"].as_f64()?.clamp(560.,2160.);
    let pos=match (v["x"].as_f64(),v["y"].as_f64()){
        (Some(x),Some(y)) if x>-4000. && y>-4000. && x<8000. && y<4000. => Some((x,y)),
        _ => None,
    };
    let maximized=v["maximized"].as_bool().unwrap_or(false);
    Some((w,h,pos,maximized))
}
#[cfg(feature="desktop")]
fn save_window_state(win:&tauri::WebviewWindow){
    let maximized=win.is_maximized().unwrap_or(false);
    if maximized{
        let prev=std::fs::read_to_string("private-data/window.json").ok()
            .and_then(|s|serde_json::from_str::<Value>(&s).ok())
            .unwrap_or_else(||json!({"width":1240.0,"height":800.0}));
        let out=json!({"width":prev["width"],"height":prev["height"],"x":prev["x"],"y":prev["y"],"maximized":true});
        let _=std::fs::write("private-data/window.json",out.to_string());
        return;
    }
    let scale=win.scale_factor().unwrap_or(1.0);
    let Ok(size)=win.inner_size() else{return};
    let w=(size.width as f64)/scale;
    let h=(size.height as f64)/scale;
    if w<860. || h<560. {return}
    let pos=win.outer_position().ok();
    let mut out=json!({"width":w.round(),"height":h.round(),"maximized":false});
    if let Some(p)=pos{
        out["x"]=json!(p.x as f64);
        out["y"]=json!(p.y as f64);
    }
    let _=std::fs::write("private-data/window.json",out.to_string());
}
fn parse_party_arg()->Option<String>{
    for arg in std::env::args().skip(1){
        if let Some(rest)=arg.strip_prefix("esllmusic://party/"){
            let code:String=rest.chars().take_while(|c|c.is_ascii_alphanumeric()).collect();
            if code.len()==6{return Some(code.to_ascii_uppercase());}
        }
    }
    None
}
fn parse_track_arg()->Option<String>{
    for arg in std::env::args().skip(1){
        if let Some(rest)=arg.strip_prefix("esllmusic://track/"){
            let token:String=rest.chars().take_while(|c|c.is_ascii_alphanumeric()||*c=='-'||*c=='_').collect();
            if !token.is_empty()&&token.len()<=1600{return Some(token);}
        }
    }
    None
}
fn forward_party_to_running(port:&str,code:&str)->bool{
    use std::io::Write;
    let Ok(mut stream)=std::net::TcpStream::connect(format!("127.0.0.1:{port}")) else{return false};
    let body=format!(r#"{{"code":"{code}"}}"#);
    let req=format!("POST /api/party/open HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len());
    stream.write_all(req.as_bytes()).is_ok()
}
fn forward_track_to_running(port:&str,token:&str)->bool{
    use std::io::Write;
    let Ok(mut stream)=std::net::TcpStream::connect(format!("127.0.0.1:{port}")) else{return false};
    let body=json!({"token":token}).to_string();
    let req=format!("POST /api/track/open HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len());
    stream.write_all(req.as_bytes()).is_ok()
}
fn main(){
    #[cfg(all(windows,feature="desktop"))]
    if let Err(e)=media::identify(){eprintln!("Windows app identity: {e}");}
    let launch_party=parse_party_arg();
    let launch_track=parse_track_arg();
    let dir=std::env::current_exe().unwrap().parent().unwrap().to_owned();
    if dir.join("local.mjs").exists(){std::env::set_current_dir(dir).unwrap()}
    else if !std::path::Path::new("local.mjs").exists(){std::env::set_current_dir(dir.join("../../..")).unwrap()}
    let port=std::env::var("ESLL_PORT").ok().and_then(|v|v.parse::<u16>().ok()).filter(|p|*p>1024)
        .unwrap_or(if cfg!(feature="desktop"){5197}else{5195}).to_string();
    if let Some(ref code)=launch_party{
        if forward_party_to_running(&port,code){return;}
    }
    if let Some(ref token)=launch_track{
        if forward_track_to_running(&port,token){return;}
    }
    std::fs::create_dir_all("private-data").unwrap();
    let db=database("private-data/matches.sqlite").unwrap();
    let server=Server::http("127.0.0.1:0").unwrap();
    let addr=server.server_addr().to_string();
    let secret=std::collections::hash_map::RandomState::new();
    use std::hash::BuildHasher;
    let token=format!("{:x}{:x}",secret.hash_one(0),secret.hash_one(1));
    let mut cmd=Command::new(if std::path::Path::new("node.exe").exists(){"./node.exe"}else{"node"});
    #[cfg(windows)] {use std::os::windows::process::CommandExt;cmd.creation_flags(0x08000000);}
    // The centrally configured build origin is public deployment metadata,
    // never a token. Explicit local-test mode instead launches its own host.
    let local_discord=launch_local_discord();
    cmd.env("ESLL_DESKTOP_DISCORD_ORIGIN",option_env!("ESLL_DISCORD_SERVER_URL").unwrap_or(""));
    cmd.env_remove("ESLL_LOCAL_HOST_PROOF_KEY");
    if let Some((_,key))=local_discord.as_ref(){cmd.env("ESLL_LOCAL_HOST_PROOF_KEY",key);}
    let mut child=Catalog(cmd.arg("local.mjs").env("PORT",&port).env("ESLL_ENGINE",&addr).env("ESLL_TOKEN",&token).stdout(Stdio::piped()).stdin(Stdio::piped()).spawn().expect("Node.js 24+"));
    #[cfg(feature="desktop")]
    let win_slot:std::sync::Arc<std::sync::Mutex<Option<tauri::WebviewWindow>>>=std::sync::Arc::new(std::sync::Mutex::new(None));
    #[cfg(feature="desktop")]
    let win_thread=std::sync::Arc::clone(&win_slot);
    std::thread::spawn(move||{
        #[cfg(feature="desktop")]
        let mut normal_size=None;
        #[cfg(feature="desktop")]
        let mut restore_maximized=false;
        for mut req in server.incoming_requests(){
            if !matches!(req.url(),"/resolve"|"/media"|"/window") || !req.headers().iter().any(|h|h.field.equiv("X-Engine")&&h.value.as_str()==token){
                let _=req.respond(Response::empty(403));continue
            }
            let mut data=String::new();
            let _=req.as_reader().take(262144).read_to_string(&mut data);
            if req.url()=="/media" {
                #[cfg(all(windows,feature="desktop"))]
                if let Ok(v)=serde_json::from_str(&data){
                    if let Err(e)=media::update(&v){eprintln!("Windows metadata: {e}");}
                }
                let _=req.respond(Response::empty(204));continue
            }
            if req.url()=="/window" {
                #[cfg(feature="desktop")]
                if let Ok(v)=serde_json::from_str::<Value>(&data){
                    if let Some(win)=win_thread.lock().ok().and_then(|g|g.clone()){
                        match v["action"].as_str(){
                            Some("minimize")=>{let _=win.minimize();}
                            Some("maximize")=>{
                                if win.is_maximized().unwrap_or(false){let _=win.unmaximize();}
                                else{let _=win.maximize();}
                            }
                            Some("mini")=>{
                                if normal_size.is_none(){
                                    restore_maximized=win.is_maximized().unwrap_or(false);
                                    if restore_maximized{let _=win.unmaximize();}
                                    normal_size=win.inner_size().ok();
                                }
                                let _=win.set_min_size(Some(tauri::LogicalSize::new(340.,96.)));
                                let _=win.set_size(tauri::LogicalSize::new(420.,110.));
                                let _=win.set_always_on_top(true);
                            }
                            Some("restore")=>{
                                let _=win.set_always_on_top(false);
                                let _=win.set_min_size(Some(tauri::LogicalSize::new(240.,240.)));
                                if let Some(size)=normal_size.take(){let _=win.set_size(size);}
                                if restore_maximized{let _=win.maximize();restore_maximized=false;}
                            }
                            Some("close")=>{let _=win.close();}
                            Some("drag")=>{let _=win.start_dragging();}
                            _=>{}
                        }
                    }
                }
                let _=req.respond(Response::empty(204));continue
            }
            let now=SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs() as i64;
            let response=serde_json::from_str(&data).ok().and_then(|v|lookup(&db,v,now).ok()).unwrap_or(Value::Null);
            let _=req.respond(Response::from_string(response.to_string()));
        }
    });
    let mut url=String::new();
    BufReader::new(child.0.stdout.take().unwrap()).read_line(&mut url).unwrap();
    assert_eq!(url.trim(),format!("http://127.0.0.1:{port}"),"Server startup failed");
    println!("{url}");
    #[cfg(feature="desktop")]
    tauri::Builder::default().setup(move|app|{
        let saved=load_window_state();
        let (init_w,init_h)=saved.as_ref().map(|s|(s.0,s.1)).unwrap_or((1240.,800.));
        let target_url=match (&launch_party,&launch_track){
            (Some(code),_)=>format!("{}/?party={code}",url.trim().trim_end_matches('/')),
            (_,Some(token))=>format!("{}/?track={token}",url.trim().trim_end_matches('/')),
            _=>url.trim().to_string()
        };
        let mut builder=tauri::WebviewWindowBuilder::new(app,"main",tauri::WebviewUrl::External(target_url.parse()?))
            .title("esll // music").decorations(false).inner_size(init_w,init_h).min_inner_size(240.,240.);
        // Only the native SMTC session should own the Windows media flyout.
        #[cfg(windows)]
        {
            builder=builder.additional_browser_args("--disable-features=HardwareMediaKeyHandling,msWebOOUI,msPdfOOUI --autoplay-policy=no-user-gesture-required");
        }
        if let Some((_,_,Some((x,y)),_))=saved{
            builder=builder.position(x,y);
        }
        if let Some((_,_,_,true))=saved{
            builder=builder.maximized(true);
        }
        let window=builder.build()?;
        let win_ev=window.clone();
        window.on_window_event(move|event|{
            match event{
                tauri::WindowEvent::Resized(_)|tauri::WindowEvent::Moved(_)|tauri::WindowEvent::CloseRequested{..}=>{
                    save_window_state(&win_ev);
                }
                _=>{}
            }
        });
        if let Ok(mut slot)=win_slot.lock(){*slot=Some(window.clone());}
        #[cfg(windows)]
        if let Err(e)=media::install(window){eprintln!("Windows media controls: {e}");}
        Ok(())
    }).run(tauri::generate_context!()).expect("WebView2");
    #[cfg(not(feature="desktop"))]
    child.0.wait().unwrap();
}
#[test]
fn cache_orders_records_and_expires(){
    let db=database(":memory:").unwrap();
    let v=json!({"key":"test","items":[{"source":"yt","video":true,"rank":1.0},{"source":"yt","video":false,"rank":0.9},{"source":"dz","clip":42,"rank":1.0},{"source":"sc","rank":0.92,"access":"ALLOW"},{"source":"sc","rank":0.71},{"source":"sc","rank":1.0,"access":"BLOCK"}]});
    let result=lookup(&db,v,1).unwrap();
    assert_eq!(result["items"][0]["source"],"sc");
    assert_eq!(result["items"].as_array().unwrap().len(),4);
    assert_eq!(result["items"][1]["video"],false);
    assert_eq!(result["items"][2]["video"],true);
    assert_eq!(result,lookup(&db,json!({"key":"test"}),2).unwrap());
    assert!(lookup(&db,json!({"key":"test"}),86401).unwrap().is_null());
}

#[test]
fn local_discord_ready_requires_exact_origin_and_key(){
    let key="a".repeat(64);
    let valid=json!({"type":"esll-local-host-ready","origin":LOCAL_DISCORD_ORIGIN,"proofKey":key});
    assert_eq!(local_discord_ready(&valid.to_string()),Some("a".repeat(64)));
    for invalid in [
        json!({"type":"esll-local-host-ready","origin":"http://127.0.0.1:5195","proofKey":"a".repeat(64)}),
        json!({"type":"other","origin":LOCAL_DISCORD_ORIGIN,"proofKey":"a".repeat(64)}),
        json!({"type":"esll-local-host-ready","origin":LOCAL_DISCORD_ORIGIN,"proofKey":"g".repeat(64)}),
        json!({"type":"esll-local-host-ready","origin":LOCAL_DISCORD_ORIGIN,"proofKey":"a".repeat(63)}),
    ]{assert!(local_discord_ready(&invalid.to_string()).is_none());}
}

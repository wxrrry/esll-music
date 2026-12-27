use windows::{core::{factory, Result, HSTRING}, Foundation::{TypedEventHandler,Uri}, Media::{SystemMediaTransportControls as Controls,SystemMediaTransportControlsButton as Button,SystemMediaTransportControlsButtonPressedEventArgs as Pressed,MediaPlaybackStatus as Status,MediaPlaybackType}, Storage::Streams::RandomAccessStreamReference,Win32::System::WinRT::ISystemMediaTransportControlsInterop};
use std::sync::OnceLock;
static CONTROLS:OnceLock<Controls>=OnceLock::new();

pub fn identify()->Result<()> {
    // Must match both the installer shortcuts and the Tauri application identifier.
    unsafe { windows::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID(windows::core::w!("music.esll.player")) }
}

pub fn install(window:tauri::WebviewWindow)->Result<()> {
    let interop:ISystemMediaTransportControlsInterop=factory::<Controls,_>()?;
    let Ok(handle)=window.hwnd() else{return Ok(())};
    let controls:Controls=unsafe{interop.GetForWindow(handle)?};
    controls.SetIsPlayEnabled(true)?;
    controls.SetIsPauseEnabled(true)?;
    controls.SetIsNextEnabled(true)?;
    controls.SetIsPreviousEnabled(true)?;
    controls.ButtonPressed(&TypedEventHandler::<Controls,Pressed>::new(move |_,args|{
        if let Some(args)=args.as_ref(){
            let action=match args.Button()?{
                Button::Play=>"play",Button::Pause=>"pause",Button::Next=>"nexttrack",
                Button::Previous=>"previoustrack",_=>return Ok(())
            };
            let _=window.eval(format!("window.systemTransport?.('{action}')"));
        }
        Ok(())
    }))?;
    let _=CONTROLS.set(controls);
    Ok(())
}
pub fn update(v:&serde_json::Value)->Result<()>{
    let Some(c)=CONTROLS.get() else{return Ok(())};
    let s=|k:&str|HSTRING::from(v[k].as_str().unwrap_or(""));
    c.SetIsEnabled(true)?;
    c.SetPlaybackStatus(if v["playing"]==true {Status::Playing}else{Status::Paused})?;
    let d=c.DisplayUpdater()?;
    d.ClearAll()?;
    d.SetType(MediaPlaybackType::Music)?;
    let props=d.MusicProperties()?;
    props.SetTitle(&s("title"))?;
    props.SetArtist(&s("artist"))?;
    props.SetAlbumTitle(&s("album"))?;
    if v["cover"].as_str().is_some_and(|x|x.starts_with("https://")){
        if let Ok(thumb)=Uri::CreateUri(&s("cover")).and_then(|u|RandomAccessStreamReference::CreateFromUri(&u)){
            let _=d.SetThumbnail(&thumb);
        }
    }
    d.Update()
}

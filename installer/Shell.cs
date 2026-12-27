using System;
using System.IO;
using System.Diagnostics;
using System.Globalization;
using System.Reflection;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Threading;
using Microsoft.Win32;

internal sealed class Setup {
    readonly Assembly assembly = Assembly.GetExecutingAssembly();
    readonly bool ru = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "ru";
    readonly string version = Assembly.GetExecutingAssembly().GetName().Version.ToString(3);
    readonly string temp = Path.Combine(Path.GetTempPath(), "esll-" + Guid.NewGuid().ToString("N"));
    Window window;
    string folder;
    bool busy, installed;
    string Text(string russian, string english) { return ru ? russian : english; }
    T Get<T>(string name) where T:class { return (T)window.FindName(name); }
    Button Btn(string name) { return Get<Button>(name); }
    void Label(string name, string text) {
        Get<TextBlock>(name).Text=text;
        if(name=="action")System.Windows.Automation.AutomationProperties.SetName(Btn("primary"),text);
    }
    string Target { get { return Path.Combine(folder,"esll-music.exe"); } }

    [STAThread]
    static int Main(string[] args) {
        try {
            var setup = new Setup();
#if !PREVIEW
            if (args.Any(a=>a.Equals("/VERYSILENT",StringComparison.OrdinalIgnoreCase)||a.Equals("/SILENT",StringComparison.OrdinalIgnoreCase))) {
                // Preserve unattended deployment with explicitly supported Inno switches.
                string[] allowed={"/SILENT","/VERYSILENT","/NORESTART","/NOICONS","/SUPPRESSMSGBOXES","/CLOSEAPPLICATIONS","/NOCLOSEAPPLICATIONS","/NORESTARTAPPLICATIONS"};
                var safe=args.Where(a=>allowed.Contains(a,StringComparer.OrdinalIgnoreCase) || a.StartsWith("/DIR=",StringComparison.OrdinalIgnoreCase) || a.StartsWith("/TASKS=",StringComparison.OrdinalIgnoreCase)).ToArray();
                if (safe.Any(a=>a.Contains("\""))) return 1;
                return setup.RunEngine(String.Join(" ",safe.Select(a=>"\""+a.TrimEnd('\\')+"\"")));
            }
#endif
            setup.Show();
            return 0;
        } catch(Exception ex) {
#if PREVIEW
            File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"preview-error.txt"),ex.ToString());
#else
            MessageBox.Show(ex.Message, "esll // music", MessageBoxButton.OK, MessageBoxImage.Error);
#endif
            return 1;
        }
    }

    void Show() {
        System.Threading.SynchronizationContext.SetSynchronizationContext(new DispatcherSynchronizationContext());
        using(var file=assembly.GetManifestResourceStream("Shell.xaml"))window=(Window)XamlReader.Load(file);
        using(var file=assembly.GetManifestResourceStream("vinyl.bmp")) {
            var image=new BitmapImage();
            image.BeginInit();image.CacheOption=BitmapCacheOption.OnLoad;image.StreamSource=file;image.EndInit();
            Get<ImageBrush>("artwork").ImageSource=image;
        }
        var work=SystemParameters.WorkArea;
        double scale=Math.Min(1,Math.Min(work.Width/828,work.Height/532));
        window.Width=828*scale;window.Height=532*scale;
        Get<Grid>("hero").MouseLeftButtonDown+=(s,e)=>{if(e.ButtonState==MouseButtonState.Pressed)window.DragMove();};
        Btn("minimize").ToolTip=Text("Свернуть","Minimize");
        Btn("minimize").Click+=(s,e)=>window.WindowState=WindowState.Minimized;
        Btn("close").ToolTip=Text("Закрыть","Close");
        Btn("close").Click+=(s,e)=>window.Close();
        window.Closing+=(s,e)=>e.Cancel=busy;
        window.PreviewKeyDown+=(s,e)=>{if(e.Key==Key.Escape&&!busy)window.Close();};
        var key=@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Uninstall\music.esll.player_is1";
        folder=Registry.GetValue(key,"InstallLocation",null) as string;
        if(String.IsNullOrWhiteSpace(folder)||!Path.IsPathRooted(folder))folder=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs","esll-music");
        folder=folder.TrimEnd('\\');
        Label("folderTitle",Text("Папка установки","Installation folder"));
        Btn("browse").Content=Text("Изменить","Change");
        Btn("browse").Click+=(s,e)=>ChooseFolder();
        var shortcut=Get<CheckBox>("shortcut");
        shortcut.Content=Text("Ярлык на рабочем столе","Desktop shortcut");
        shortcut.IsChecked=File.Exists(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),"esll music.lnk"));
        Btn("later").Content=Text("Закрыть","Close");
        Btn("later").Click+=(s,e)=>window.Close();
        Btn("primary").Click+=async(s,e)=>{
            if(busy)return;
            if(installed) {
                try {Process.Start(new ProcessStartInfo(Target){WorkingDirectory=folder,UseShellExecute=false});window.Close();}
                catch(Exception ex){Label("error",ex.Message);}
            } else await Install();
        };
        Configure();
#if PREVIEW
        if(Environment.GetCommandLineArgs().Contains("--render")){
            RenderStages();
            return;
        }
#endif
        window.ShowDialog();
    }
#if PREVIEW
    void Snapshot(string name){
        var visual=(FrameworkElement)window.Content;
        visual.Measure(new Size(828,532));
        visual.Arrange(new Rect(0,0,828,532));
        visual.UpdateLayout();
        var bitmap=new RenderTargetBitmap(828,532,96,96,PixelFormats.Pbgra32);
        bitmap.Render(visual);
        var encoder=new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(bitmap));
        using(var file=File.Create(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,name+".png")))encoder.Save(file);
    }
    void RenderStages(){
        Label("path",@"C:\Users\User\AppData\Local\Programs\esll-music");
        Label("caption",Text("УСТАНОВКА","SETUP")+"    /    v"+version);
        Label("subtitle",Text("Персональная волна, миксы и тексты песен в одном плеере.","Personal mixes, a music feed and synced lyrics in one player."));
        Label("action",Text("Установить","Install"));
        Snapshot("setup");
        var task=Install();
        var frame=new DispatcherFrame();
        var timer=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(80)};
        bool captured=false;
        timer.Tick+=(s,e)=>{
            if(!captured&&Get<Border>("fill").Width>400){Snapshot("progress");captured=true;}
            if(task.IsCompleted){timer.Stop();frame.Continue=false;}
        };
        timer.Start();
        Dispatcher.PushFrame(frame);
        task.GetAwaiter().GetResult();
        Btn("primary").IsEnabled=true;
        Snapshot("finish");
    }
#endif
    void Configure() {
        bool update=File.Exists(Target);
        Label("caption",(update?Text("ОБНОВЛЕНИЕ","UPDATE"):Text("УСТАНОВКА","SETUP"))+"    /    v"+version);
        Label("subtitle",update?Text("Медиатека и настройки останутся\nна месте.","Your library and settings will be preserved."):Text("Персональная волна, миксы и тексты песен в одном плеере.","Personal mixes, a music feed and synced lyrics in one player."));
        Label("action",update?Text("Обновить","Update"):Text("Установить","Install"));
        Label("path",folder);Get<TextBlock>("path").ToolTip=folder;
    }
    void ChooseFolder() {
        using(var dialog=new System.Windows.Forms.FolderBrowserDialog()){
            dialog.Description=Text("Выберите папку для esll // music","Choose a folder for esll // music");
            dialog.SelectedPath=folder;
            if(dialog.ShowDialog()!=System.Windows.Forms.DialogResult.OK)return;
            var selected=dialog.SelectedPath;
            folder=Path.GetFileName(selected).Equals("esll-music",StringComparison.OrdinalIgnoreCase)||File.Exists(Path.Combine(selected,"esll-music.exe"))?selected:Path.Combine(selected,"esll-music");
            Label("error","");Configure();
        }
    }
    void Progress(int percent) {
        Label("pct",percent+"%");
        Get<Border>("fill").Width=714.0*percent/100;
        Label("phase",percent<5?Text("Подготовка файлов","Preparing files"):percent<95?Text("Устанавливаем плеер","Installing the player"):Text("Завершаем установку","Finishing setup"));
    }
    void Visible(string name,bool value) { Get<FrameworkElement>(name).Visibility=value?Visibility.Visible:Visibility.Collapsed; }
    async Task Install() {
        Label("error","");
#if !PREVIEW
        if(Process.GetProcessesByName("esll-music").Length>0){
            Label("error",Text("Закройте esll // music и повторите попытку.","Close esll // music and try again."));return;
        }
#endif
        bool desktop=Get<CheckBox>("shortcut").IsChecked==true;
        busy=true;
        Visible("options",false);Visible("shortcut",false);Visible("primary",false);Visible("progress",true);
        Btn("close").IsEnabled=false;
        Label("hint",Text("Пожалуйста, не закрывайте окно до завершения установки.","Please keep this window open until setup finishes."));
        Progress(0);
        var spin=(RotateTransform)Get<Grid>("record").RenderTransform;
        if(SystemParameters.ClientAreaAnimation)spin.BeginAnimation(RotateTransform.AngleProperty,new DoubleAnimation(0,360,TimeSpan.FromSeconds(8)){RepeatBehavior=RepeatBehavior.Forever});
        var timer=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(120)};
        timer.Tick+=(s,e)=>{
            try{
                int percent;
                if(Int32.TryParse(File.ReadAllText(Path.Combine(temp,"install.progress")),out percent)&&percent>=0&&percent<=100)Progress(percent);
            }catch(IOException){}catch(UnauthorizedAccessException){}
        };
        try {
#if PREVIEW
            for(int i=1;i<=100;i++){Progress(i);await Task.Delay(70);}
#else
            timer.Start();
            string args="/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /NORESTARTAPPLICATIONS /NOCLOSEAPPLICATIONS /DIR=\""+folder+"\" /TASKS=\""+(desktop?"desktopicon":"!desktopicon")+"\"";
            int code=await Task.Run(()=>RunEngine(args));
            if(code!=0||!File.Exists(Target))throw new IOException(Text("Не удалось установить приложение. Проверьте папку и свободное место.","Installation failed. Check your folder and available disk space.")+" ("+code+")");
#endif
            installed=true;
            Label("done",Text("Всё готово","You're all set"));
            Label("doneSub",Text("Плеер установлен. Можно включать музыку.","The player is installed and ready to use."));
            Label("action",Text("Открыть плеер","Open player"));
            Label("caption","WINDOWS    /    v"+version);
            Visible("finish",true);Visible("later",true);
#if PREVIEW
            Btn("primary").IsEnabled=false;
#endif
        } catch(Exception ex) {
            Visible("options",true);Visible("shortcut",true);
            Label("error",ex.Message);
        } finally {
            timer.Stop();spin.BeginAnimation(RotateTransform.AngleProperty,null);
            busy=false;Btn("close").IsEnabled=true;
            Visible("progress",false);Visible("primary",true);
        }
    }
    int RunEngine(string args){
        Directory.CreateDirectory(temp);
        string file=Path.Combine(temp,"setup-core.exe");
        try {
            using(var src=assembly.GetManifestResourceStream("engine.exe"))
            using(var dest=new FileStream(file,FileMode.CreateNew,FileAccess.Write))src.CopyTo(dest);
            using(var process=Process.Start(new ProcessStartInfo(file,args){WorkingDirectory=temp,UseShellExecute=false})){
                process.WaitForExit();return process.ExitCode;
            }
        }finally{
            try{File.Delete(file);File.Delete(Path.Combine(temp,"install.progress"));Directory.Delete(temp,false);}catch(IOException){}catch(UnauthorizedAccessException){}
        }
    }
}

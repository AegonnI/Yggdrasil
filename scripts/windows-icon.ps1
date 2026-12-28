param([Parameter(Mandatory)][string]$Executable, [Parameter(Mandatory)][string]$Icon)
$ErrorActionPreference = 'Stop'
# Update only the fresh copy created by package-win.mjs.
$release = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\release')) + '\'
$target = (Resolve-Path -LiteralPath $Executable).Path
if (!$target.StartsWith($release,[StringComparison]::OrdinalIgnoreCase) -or [IO.Path]::GetFileName($target) -ne 'Yggdrasil.exe') { throw 'Unexpected target' }
Add-Type -TypeDefinition @"
using System;
using System.IO;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class YggdrasilIcon {
    delegate bool Callback(IntPtr module, IntPtr type, IntPtr name, IntPtr param);
    [DllImport("kernel32",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern IntPtr LoadLibraryEx(string path, IntPtr file, uint flags);
    [DllImport("kernel32",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern bool EnumResourceNames(IntPtr module,IntPtr type,Callback callback,IntPtr param);
    [DllImport("kernel32")] static extern bool FreeLibrary(IntPtr module);
    [DllImport("kernel32",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern IntPtr BeginUpdateResource(string path,bool clear);
    [DllImport("kernel32",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern bool UpdateResource(IntPtr handle,IntPtr type,IntPtr name,ushort lang,byte[] data,int size);
    [DllImport("kernel32",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern bool EndUpdateResource(IntPtr handle,bool discard);
    static void Check(bool success) { if(!success)throw new Win32Exception(Marshal.GetLastWin32Error()); }
    public static void Apply(string path,byte[] ico) {
        IntPtr group=IntPtr.Zero, lib=LoadLibraryEx(path,IntPtr.Zero,2);
        Check(lib!=IntPtr.Zero);
        try {
            EnumResourceNames(lib,(IntPtr)14,delegate(IntPtr m,IntPtr t,IntPtr name,IntPtr p) {
                if(name.ToInt64()>0 && name.ToInt64()<=65535) group=name;
                return group==IntPtr.Zero;
            },IntPtr.Zero);
        } finally { FreeLibrary(lib); }
        if(group==IntPtr.Zero) throw new Exception("Missing original application icon");
        int count=BitConverter.ToUInt16(ico,4);
        byte[] directory=new byte[6+14*count];
        Array.Copy(ico,directory,6);
        IntPtr h=BeginUpdateResource(path,false);
        Check(h!=IntPtr.Zero);
        bool discard=true;
        try {
            for(int i=0;i<count;i++){
                int entry=6+i*16, offset=BitConverter.ToInt32(ico,entry+12), size=BitConverter.ToInt32(ico,entry+8);
                byte[] frame=new byte[size];
                Array.Copy(ico,offset,frame,0,size);
                Array.Copy(ico,entry,directory,6+14*i,12);
                Array.Copy(BitConverter.GetBytes((ushort)(i+1)),0,directory,18+i*14,2);
                Check(UpdateResource(h,(IntPtr)3,(IntPtr)(i+1),1033,frame,size));
            }
            Check(UpdateResource(h,(IntPtr)14,group,1033,directory,directory.Length));
            discard=false;
        } finally { Check(EndUpdateResource(h,discard)); }
    }
}
"@
[YggdrasilIcon]::Apply($target,[IO.File]::ReadAllBytes($Icon))

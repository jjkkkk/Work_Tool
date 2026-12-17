#include <windows.h>
#include <wchar.h>
int WINAPI wWinMain(HINSTANCE h, HINSTANCE prev, PWSTR args, int show) {
    wchar_t base[32768], cmd[32768];
    GetModuleFileNameW(NULL,base,32768);
    *wcsrchr(base,L'\\')=0;
    if (swprintf(cmd,32768,L"\"%ls\\runtime\\pythonw.exe\" \"%ls\\runtime\\desktop.py\"",base,base)<0) return 1;
    STARTUPINFOW si={sizeof(si)};
    PROCESS_INFORMATION pi={0};
    if(!CreateProcessW(NULL,cmd,NULL,NULL,FALSE,0,NULL,base,&si,&pi)){
        MessageBoxW(NULL,L"ZIP 전체를 풀고 다시 실행해 주세요.",L"WorkToolkit",MB_ICONERROR);
        return 1;
    }
    CloseHandle(pi.hProcess);
    CloseHandle(pi.hThread);
    return 0;
}

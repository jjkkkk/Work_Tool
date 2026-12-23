#include <windows.h>
#include <wchar.h>
int wmain(int argc,wchar_t **argv) {
    if(argc<2 || wcscmp(argv[1],L"chrome-extension://phbaggcijhlcdeofeoielhahlfacefii/"))return 2;
    wchar_t base[32768], cmd[32768];
    if(!GetModuleFileNameW(NULL,base,32768))return 1;
    *wcsrchr(base,L'\\')=0;
    if(swprintf(cmd,32768,L"\"%ls\\runtime\\python.exe\" \"%ls\\runtime\\bridge.py\" %ls",base,base,argv[1])<0)return 1;
    STARTUPINFOW si={sizeof(si)};
    si.dwFlags=STARTF_USESTDHANDLES;
    si.hStdInput=GetStdHandle(STD_INPUT_HANDLE);
    si.hStdOutput=GetStdHandle(STD_OUTPUT_HANDLE);
    si.hStdError=GetStdHandle(STD_ERROR_HANDLE);
    SetHandleInformation(si.hStdInput,HANDLE_FLAG_INHERIT,HANDLE_FLAG_INHERIT);
    SetHandleInformation(si.hStdOutput,HANDLE_FLAG_INHERIT,HANDLE_FLAG_INHERIT);
    PROCESS_INFORMATION pi={0};
    if(!CreateProcessW(NULL,cmd,NULL,NULL,TRUE,CREATE_NO_WINDOW,NULL,base,&si,&pi))return 1;
    CloseHandle(pi.hThread);
    WaitForSingleObject(pi.hProcess,INFINITE);
    CloseHandle(pi.hProcess);
    return 0;
}

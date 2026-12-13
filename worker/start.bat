@echo off
chcp 65001 >nul
title 쇼츠닥터 PC 워커
cd /d "%~dp0"

echo [1/3] FFmpeg 확인...
where ffmpeg >nul 2>nul
if errorlevel 1 (
  if not exist "bin\ffmpeg.exe" (
    dir /s /b "%LOCALAPPDATA%\Microsoft\WinGet\Packages\Gyan.FFmpeg*\ffmpeg.exe" >nul 2>nul
    if errorlevel 1 (
      echo     FFmpeg 가 없어 설치합니다. 잠시 기다려 주세요...
      winget install -e --id Gyan.FFmpeg --accept-package-agreements --accept-source-agreements
    )
  )
)

echo [2/3] Python 환경 확인...
if not exist ".venv\Scripts\python.exe" (
  where py >nul 2>nul && (py -3.12 -m venv .venv || py -3 -m venv .venv)
  if not exist ".venv\Scripts\python.exe" (
    python -m venv .venv
  )
  if not exist ".venv\Scripts\python.exe" (
    echo     Python 이 없습니다. 설치 후 다시 실행합니다...
    winget install -e --id Python.Python.3.12 --scope user --accept-package-agreements --accept-source-agreements
    echo     설치가 끝났으면 이 창을 닫고 start.bat 을 다시 실행해 주세요.
    pause
    exit /b 1
  )
)
".venv\Scripts\python.exe" -m pip install -q --disable-pip-version-check -r requirements.txt
if errorlevel 1 (
  echo     패키지 설치에 실패했습니다. 인터넷 연결을 확인해 주세요.
  pause
  exit /b 1
)

echo [3/3] 워커 시작 (처음 자막을 만들 때 음성 인식 모델 약 1.6GB 를 받습니다)
".venv\Scripts\python.exe" server.py
pause

# 포켓몬 Z 웹 실행기

스페인어 팬게임 「Pokémon Z」(Pokémon Essentials, RPG Maker XP)를 휴대폰·PC 브라우저에서 실행하는 페이지입니다.
**이 저장소에는 게임 파일이 들어 있지 않습니다.** 원본 게임 zip과 한글패치 zip을 사용자가 직접 골라 넣으면,
페이지가 두 파일을 합쳐 그 기기의 브라우저 저장소(OPFS)에 설치한 뒤 실행합니다. 파일은 어디로도 업로드되지 않습니다.

## 사용법

1. 휴대폰 Chrome(안드로이드) 또는 Safari(iOS 17 이상)로 이 페이지를 엽니다. 시크릿 모드에서는 동작하지 않습니다.
2. zip 두 개는 먼저 휴대폰에 내려받아 두세요(파일 선택 창에서 구글 드라이브의 파일을 바로 고르면 매우 느립니다). 「원본 게임 zip」에 `POKEMON Z V2.13.zip`, 「한글패치 zip」에 한글패치 zip을 고르고 「설치」를 누릅니다(약 1GB 공간 필요, 몇 분).
3. 「게임 시작」을 누릅니다. 처음에는 엔진(약 43MB)을 내려받고, 게임이 뜨기까지 1~2분 걸립니다.
   - 시작 단계에서 엔진이 멈추면 페이지가 자동으로 다시 불러옵니다. 그때는 「게임 시작」을 한 번 더 누르세요.
4. 이름 입력처럼 글자를 넣는 화면이 나오면 입력 창이 자동으로 뜹니다(왼쪽 위 「가」 버튼으로도 열 수 있습니다). 한글도 됩니다.

JoiPlay(안드로이드 앱)로 하려면: 시작 화면의 「JoiPlay용 게임 zip 만들기」에서 원본 zip과 한글패치 zip을 고르면, 패치를 덮어쓴 게임 폴더를 zip 하나(`PokemonZ-KR-JoiPlay.zip`)로 내려받습니다. 원본 zip의 데이터를 다시 압축하지 않고 그대로 이어 붙이므로 빠르고, 웹 세이브도 넣을 수 있습니다. 압축을 풀고 JoiPlay에서 `Game.exe`를 고르면 됩니다.

조작: 화면 버튼(십자 방향키 / 확인 / 취소(메뉴) / A / X / » 빨리감기). 세로로 들면 게임은 위, 조작 패널은 아래로 바뀝니다. 키보드는 방향키, Z·Enter = 확인, X·Esc = 취소, Shift = A.
세이브는 이 브라우저의 사이트 데이터에 저장됩니다. 사이트 데이터를 지우면 세이브도 지워집니다.

## 구성

| 파일 | 내용 |
|---|---|
| `index.html`, `assets/main.js` | 설치·실행 화면. `main.js`의 앞부분은 아래 Nostalgist 기반 실행기 번들, 뒷부분이 이 페이지용 코드입니다. |
| `assets/builder.js` | 원본 zip과 패치 zip을 16MB씩 순서대로 읽어 압축 없는 비고형 7z 묶음(`pokemonz.7z`)을 OPFS에 만드는 워커. 세이브 백업 쓰기도 맡습니다. |
| `assets/pz_fix.rb` | 엔진 시작 전에 실행하는 보정 스크립트(Preload). `main.js`에도 같은 내용이 들어 있습니다. |
| `mkxp-z_libretro.js`, `.wasm` | mkxp-z libretro 코어 + RetroArch 웹 빌드 |
| `coi-serviceworker.min.js` | GitHub Pages에서 SharedArrayBuffer를 쓰기 위한 cross-origin isolation 서비스 워커 |

시작 속도를 위한 구성:

- 게임 묶음은 zip이 아니라 7z입니다. 엔진(PhysFS)은 zip이면 파일 정보를 볼 때마다 디스크의 로컬 헤더를 다시 읽어 시작에 1분 넘게 걸렸습니다. 7z는 목록을 한 번에 읽습니다.
- 엔진의 세이브 폴더는 메모리에 둡니다. 시작할 때 OPFS의 세이브를 메모리로 복사하고, 3초마다(그리고 탭을 벗어날 때) 바뀐 파일만 OPFS `saves/mkxp-z/`에 백업합니다.
  세이브 폴더가 OPFS에 있으면 엔진이 게임 파일을 찾을 때마다 OPFS를 먼저 뒤져 느려집니다.
- 크기 0인 원본 파일(`Data/amadeus.dat`, `Data/progreso1.dat` 등)은 7z 판독기가 열지 못해 세이브 폴더에 둡니다.

`pz_fix.rb`가 보정하는 것(libretro 판 엔진과 Windows 전용 코드의 차이):

- Windows 환경 변수(`TEMP` 등)가 없어서 맵 로딩 중에 멈추는 문제
- `Input.triggerex?` 등이 Windows 키코드(VK)를 SDL 스캔코드로 잘못 읽는 문제(예: Enter가 J로 인식됨)
- `Input.gets`(글자 입력)가 늘 비어 있어 이름을 넣을 수 없는 문제. 페이지가 숫자패드 키로 유니코드 코드포인트를 보내 한글을 입력합니다.
- 게임이 640×480 화면의 512×384 영역만 쓰고 Windows 창 크기로 잘라 보이던 방식을 웹에서 512×384 화면으로 맞춤

## 출처와 라이선스

- **mkxp-z** (GPL-2.0-or-later) — libretro 코어는 [mkxp-z pull request 255](https://github.com/mkxp-z/mkxp-z/pull/255)의 브라우저 빌드입니다.
  `mkxp-z_libretro.js` / `.wasm`은 [white-axe.github.io/mkxp-z-libretro-emscripten](https://white-axe.github.io/mkxp-z-libretro-emscripten/)에 공개된 빌드(mkxp-z 2.4.2/5cd3203, RetroArch 1.22.2)를 그대로 사용했습니다.
  소스: https://github.com/mkxp-z/mkxp-z/pull/255
- **RetroArch** (GPL-3.0) — https://github.com/libretro/RetroArch
- **Ruby** (Ruby License / BSD-2-Clause) — 코어에 포함된 Ruby 3.3
- **Nostalgist.js** (MIT) — https://github.com/arianrhodsandlot/nostalgist . `assets/main.js` 앞부분 번들은 위 white-axe 페이지의 Nostalgist 실행기 번들(Dexie, spin.js, progressbar.js, virtual-gamepad 등 포함)을 바탕으로 했습니다.
- **coi-serviceworker** (MIT) — https://github.com/gzuidhof/coi-serviceworker
- **fflate** (MIT) — https://github.com/101arrowz/fflate (`assets/fflate.min.js`, 설치 때 zip 압축 해제)

이 페이지용으로 새로 작성한 코드(`assets/builder.js`, `assets/pz_fix.rb`, `assets/main.js`의 뒷부분, `index.html`)는 GPL-3.0으로 배포합니다.

「Pokémon Z」와 한글패치의 저작권은 각 제작자에게 있으며, 이 저장소에는 그 파일이 포함되어 있지 않습니다.
Pokémon은 Nintendo / Creatures Inc. / GAME FREAK inc.의 상표입니다.

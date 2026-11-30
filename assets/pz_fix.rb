# pz_fix.rb - 웹(mkxp-z libretro)에서 Pokemon Z를 돌리기 위한 보정

# 1) Windows에만 있는 환경 변수를 기대하는 스크립트가 nil 오류로 멈추지 않게 채운다.
ENV["TEMP"] ||= "."
ENV["TMP"] ||= "."
ENV["SystemRoot"] ||= "C:\\Windows"
ENV["windir"] ||= "C:\\Windows"

module Input
  # 2) libretro 판 엔진의 Input.*ex? 는 정수를 Windows 가상 키코드(VK)가 아니라 SDL 스캔코드로,
  #    RGSS1에서는 심볼을 무조건 0으로 읽는다. PC판(mkxp-z)과 같게 VK/심볼 -> SDL 스캔코드로 바꿔 준다.
  PZ_VK = {
    0x03 => 155, 0x08 => 42, 0x09 => 43, 0x0c => 156, 0x0d => 40, 0x13 => 72, 0x14 => 57, 0x1b => 41,
    0x20 => 44, 0x21 => 75, 0x22 => 78, 0x23 => 77, 0x24 => 74, 0x25 => 80, 0x26 => 82, 0x27 => 79,
    0x28 => 81, 0x29 => 119, 0x2b => 116, 0x2c => 70, 0x2d => 73, 0x2e => 76, 0x2f => 117, 0x30 => 39,
    0x5b => 227, 0x5c => 231, 0x5d => 101, 0x5f => 282, 0x60 => 98, 0x6a => 85, 0x6b => 87, 0x6c => 40,
    0x6d => 86, 0x6e => 220, 0x6f => 84, 0x90 => 83, 0x91 => 71, 0xa0 => 225, 0xa1 => 229, 0xa2 => 224,
    0xa3 => 228, 0xa4 => 226, 0xa5 => 230, 0xad => 127, 0xae => 129, 0xaf => 128, 0xba => 51, 0xbb => 46,
    0xbc => 54, 0xbd => 45, 0xbe => 55, 0xbf => 56, 0xc0 => 53, 0xdb => 47, 0xdc => 49, 0xdd => 48,
    0xde => 52, 0xe2 => 100
  }
  (0x31..0x39).each { |vk| PZ_VK[vk] = 30 + (vk - 0x31) }
  (0x41..0x5a).each { |vk| PZ_VK[vk] = 4 + (vk - 0x41) }
  (0x61..0x69).each { |vk| PZ_VK[vk] = 89 + (vk - 0x61) }
  (0x70..0x7b).each { |vk| PZ_VK[vk] = 58 + (vk - 0x70) }
  (0x7c..0x87).each { |vk| PZ_VK[vk] = 104 + (vk - 0x7c) }
  PZ_SYM = {
    "RETURN" => 40, "ENTER" => 40, "ESCAPE" => 41, "BACKSPACE" => 42, "TAB" => 43, "SPACE" => 44,
    "MINUS" => 45, "EQUALS" => 46, "LEFTBRACKET" => 47, "RIGHTBRACKET" => 48, "BACKSLASH" => 49,
    "SEMICOLON" => 51, "APOSTROPHE" => 52, "GRAVE" => 53, "COMMA" => 54, "PERIOD" => 55, "SLASH" => 56,
    "CAPSLOCK" => 57, "PRINTSCREEN" => 70, "SCROLLLOCK" => 71, "PAUSE" => 72, "INSERT" => 73,
    "HOME" => 74, "PAGEUP" => 75, "DELETE" => 76, "END" => 77, "PAGEDOWN" => 78, "RIGHT" => 79,
    "LEFT" => 80, "DOWN" => 81, "UP" => 82, "NUMLOCKCLEAR" => 83, "KP_DIVIDE" => 84,
    "KP_MULTIPLY" => 85, "KP_MINUS" => 86, "KP_PLUS" => 87, "KP_ENTER" => 88, "KP_0" => 98,
    "KP_PERIOD" => 99, "LCTRL" => 224, "LSHIFT" => 225, "LALT" => 226, "LGUI" => 227,
    "RCTRL" => 228, "RSHIFT" => 229, "RALT" => 230, "RGUI" => 231
  }
  ("A".."Z").each_with_index { |c, i| PZ_SYM[c] = 4 + i }
  ("1".."9").each_with_index { |c, i| PZ_SYM[c] = 30 + i; PZ_SYM["KP_" + c] = 89 + i }
  PZ_SYM["0"] = 39
  (1..12).each { |i| PZ_SYM["F#{i}"] = 57 + i }
  (13..24).each { |i| PZ_SYM["F#{i}"] = 91 + i }

  class << self
    def pz_mod_button(code)
      case code
      when 0x10 then Input::SHIFT
      when 0x11 then Input::CTRL
      when 0x12 then Input::ALT
      when 0x01 then (Input.const_defined?(:MOUSELEFT) ? Input::MOUSELEFT : nil)
      when 0x02 then (Input.const_defined?(:MOUSERIGHT) ? Input::MOUSERIGHT : nil)
      when 0x04 then (Input.const_defined?(:MOUSEMIDDLE) ? Input::MOUSEMIDDLE : nil)
      end
    end

    def pz_scancode(code)
      if code.is_a?(Integer)
        PZ_VK[code] || 0
      elsif code.is_a?(Symbol) || code.is_a?(String)
        PZ_SYM[code.to_s.upcase] || 0
      else
        0
      end
    end

    [[:pressex?, :press?], [:triggerex?, :trigger?], [:repeatex?, :repeat?], [:releaseex?, :release?]].each do |ex, btn|
      next unless method_defined?(ex)
      orig = :"pz_orig_#{ex.to_s.chomp('?')}"
      alias_method orig, ex unless method_defined?(orig)
      define_method(ex) do |code|
        if code.is_a?(Integer) && [0x01, 0x02, 0x04, 0x10, 0x11, 0x12].include?(code)
          b = pz_mod_button(code)
          b ? send(btn, b) : false
        else
          send(orig, pz_scancode(code))
        end
      end
    end

    if method_defined?(:repeatcount)
      alias_method :pz_orig_repeatcount, :repeatcount unless method_defined?(:pz_orig_repeatcount)
      def repeatcount(code)
        pz_orig_repeatcount(pz_scancode(code))
      end
    end

    # 3) 글자 입력. libretro 판 엔진은 Input.gets가 늘 빈 문자열이라 이름을 못 넣는다.
    #    - PC 키보드: 영문/숫자/공백 키를 직접 글자로 바꾼다.
    #    - 웹 페이지의 '가' 버튼: 숫자패드 1~9와 *(=0)로 유니코드 코드포인트를 십진수로 보내고
    #      숫자패드 + 로 한 글자를 확정한다(한글 포함 어떤 글자든 가능).
    alias_method :pz_orig_gets, :gets if method_defined?(:gets) && !method_defined?(:pz_orig_gets)

    def gets
      s = +""
      # 새 글자 입력 화면이 열리면 웹 페이지에 알려 입력 창을 띄우게 한다.
      begin
        fc = Graphics.frame_count
        puts "[pz] text-input-start" if @pz_last_gets.nil? || fc - @pz_last_gets > 20 || fc < @pz_last_gets
        @pz_last_gets = fc
      rescue StandardError
      end
      begin
        o = respond_to?(:pz_orig_gets) ? pz_orig_gets : nil
        s << o.to_s if o
      rescue StandardError
      end
      begin
        @pz_digits ||= +""
        # 숫자패드 0은 엔진에서 취소(B)에도 묶여 있어서, 0은 숫자패드 * 로 보낸다.
        (0x61..0x69).each { |vk| @pz_digits << (vk - 0x60).to_s if triggerex?(vk) }
        @pz_digits << "0" if triggerex?(0x6A)
        if triggerex?(0x6B)
          cp = @pz_digits.to_i
          @pz_digits = +""
          s << [cp].pack("U") if cp > 0 && cp < 0x110000
        end
        shift = pressex?(0x10)
        (0x41..0x5A).each { |vk| s << (shift ? vk : vk + 32).chr if repeatex?(vk) }
        (0x30..0x39).each { |vk| s << vk.chr if repeatex?(vk) }
        s << " " if repeatex?(0x20)
        s << "-" if repeatex?(0xBD)
        s << "." if repeatex?(0xBE)
      rescue StandardError
      end
      s.force_encoding(Encoding::UTF_8)
    end
  end
end

# 4) 화면 크기 변경. libretro 판 엔진은 가로세로 비율이 같은 크기로 바꾸면(640x480 -> 512x384)
#    RetroArch 화면을 다시 만들지 않아 그림이 일부 영역에만 그려진다.
#    비율을 1픽셀 어긋나게 한 번 바꿨다가 되돌려 화면을 새로 만들게 한다.
module Graphics
  class << self
    if method_defined?(:resize_screen) && !method_defined?(:pz_orig_resize_screen)
      alias_method :pz_orig_resize_screen, :resize_screen
      # 게임 스크립트가 Graphics.width/height를 덮어쓰므로 실제 크기는 따로 기억한다(RGSS1 시작 크기 640x480).
      def resize_screen(w, h)
        @pz_size ||= [640, 480]
        begin
          cw, ch = @pz_size
          if (w != cw || h != ch) && w * ch == h * cw
            pz_orig_resize_screen(w, h + 1)
          end
        rescue StandardError
        end
        r = pz_orig_resize_screen(w, h)
        @pz_size = [w, h]
        r
      end
    end
  end
end

# 5) 이 게임은 640x480 화면의 왼쪽 위 512x384에만 그리고, Windows에서는 창을 512x384로 줄여(Win32API)
#    나머지를 잘라 보여 준다. 웹에는 그 기능이 없으므로 처음부터 화면을 512x384로 맞춘다.
begin
  Graphics.resize_screen(512, 384)
rescue StandardError
end

# 6) 게임이 파일을 다 쓰면(세이브 등) 웹 페이지에 알려 브라우저 저장소에 바로 백업하게 한다.
class << File
  unless method_defined?(:pz_orig_open)
    alias_method :pz_orig_open, :open
    def open(*a, **k, &b)
      m = a[1] || k[:mode]
      w = (m.is_a?(String) && m =~ /[wa+]/) || (m.is_a?(Integer) && (m & (File::WRONLY | File::RDWR)) != 0)
      return pz_orig_open(*a, **k, &b) unless b && w
      r = pz_orig_open(*a, **k, &b)
      puts "[pz] file-written"
      r
    end
  end
end

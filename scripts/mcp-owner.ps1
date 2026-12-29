param([ValidateSet('choose','approve','closed')][string]$Action)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
if ($Action -eq 'closed') {
    if (-not (Get-Process | Where-Object { $_.Id -ne $request.pid -and $_.ProcessName -in 'Yggdrasil','electron' })) { [Console]::Write('yes') }
    exit 0
}
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
$form = [Windows.Forms.Form]::new()
$form.Text = 'Иггдрасиль · MCP'
$form.StartPosition = 'CenterScreen'
$form.ClientSize = [Drawing.Size]::new(760,520)
$form.MinimumSize = [Drawing.Size]::new(680,420)
$form.Font = [Drawing.Font]::new('Segoe UI',10)
$form.BackColor = [Drawing.ColorTranslator]::FromHtml('#242424')
$form.ForeColor = [Drawing.Color]::White
function Add-ActionButton($text,$x,$width) {
    $b = [Windows.Forms.Button]::new()
    $b.Text = $text
    $b.SetBounds($x,460,$width,40)
    $b.Anchor='Bottom, Right'
    $b.ForeColor=[Drawing.Color]::Black
    $b.BackColor=[Drawing.ColorTranslator]::FromHtml('#c5ad5b')
    $form.Controls.Add($b)
    return $b
}
$cancel=Add-ActionButton 'Отмена' 595 145
$cancel.DialogResult='Cancel'
$form.CancelButton=$cancel
$form.AcceptButton=$cancel
$ok=Add-ActionButton 'Подтвердить правку' 345 235
$ok.DialogResult='OK'
$header=[Windows.Forms.Label]::new()
$header.SetBounds(18,15,720,82)
$header.Anchor='Left, Top, Right'
$header.UseMnemonic=$false
$form.Controls.Add($header)
$box=[Windows.Forms.TextBox]::new()
$box.SetBounds(20,105,720,335)
$box.Anchor='Top, Bottom, Left, Right'
$box.BackColor=[Drawing.ColorTranslator]::FromHtml('#343434')
$box.ForeColor=[Drawing.Color]::White
$form.Controls.Add($box)
if ($Action -eq 'choose') {
    $form.Text += ' · Выбор проекта'
    $header.Text='Откройте один файл .ygg для текущего сеанса ИИ. Содержимое ответов получит MCP-клиент, который может передать его внешней модели. Разрешайте доступ только доверенному клиенту.'
    $ok.Text='Разрешить чтение'
    if ($request.write) {
        $header.Text += ' Включена запись с подтверждением каждой правки. Сначала сохраните и закройте редактор.'
        $ok.Text='Чтение и планы записи'
    }
    $box.Anchor='Top, Left, Right'
    $browse=Add-ActionButton 'Выбрать файл…' 20 180
    $browse.Anchor='Bottom, Left'
    $browse.Add_Click({
        $picker=[Windows.Forms.OpenFileDialog]::new()
        $picker.Filter='Иггдрасиль (*.ygg)|*.ygg'
        if ($picker.ShowDialog($form) -eq 'OK') { $box.Text=$picker.FileName }
        $picker.Dispose()
    })
    $form.MinimumSize=[Drawing.Size]::new(680,270)
    $form.ClientSize=[Drawing.Size]::new(760,235)
    $form.ActiveControl=$box
} else {
    $form.Text += ' · Подтверждение записи'
    $header.Text="Сверьте файл и изменения. При согласии будет создана резервная копия .bak. Если есть несохранённые изменения или восстановление после сбоя, нажмите «Отмена»."
    $box.Multiline=$true
    $box.ReadOnly=$true
    $box.ScrollBars='Vertical'
    $box.WordWrap=$true
    $box.Text=$request.file + [Environment]::NewLine + $request.preview.Replace([string][char]10,[Environment]::NewLine)
    $box.SelectionStart=0
    $form.ActiveControl=$cancel
}
$form.Add_Shown({ $form.Show(); $form.Activate() })
if ($form.ShowDialog() -eq 'OK') {
    if ($Action -eq 'choose') {
        $file = $box.Text.Trim().Trim('"')
        if ($file -notmatch '^[a-zA-Z]:[\\/]' -or [IO.DriveInfo]::new($file.Substring(0,3)).DriveType -ne 'Fixed') {exit 1}
        [Console]::Write($file)
    } else { [Console]::Write('yes') }
}
$form.Dispose()

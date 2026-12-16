import os
import time
import math
import csv
import random
from datetime import datetime
import pathlib
from typing import Optional

from PIL import Image, ImageDraw, ImageFont

from display.base_display import Display
from models import Aircraft, StateInformation, WeatherForecast, UNKNOWN
from utils.logs import GetLogger
from utils.paths import (
    AIRCRAFT_COLOURS_PATH as COLOUR_PATH,
    FONT_BOLD_PATH,
    FONT_REGULAR_PATH,
    LOGO_DIR as LOGO_PATH,
    WEATHER_MONO_DIR as WEATHER_PATH,
)
from utils.utils import svg_to_png, get_svg_filename_from_code

try:
    import epaper
except ImportError:
    epaper = None

GENERIC_AIRLINE_CODE = "generic"
TRUNCATION_MARK = "..."

# TODO: Overall some colours are placed here. We should fix this.
COLOUR_GREEN = (0, 255, 0)
COLOUR_BLUE = (0, 0, 255)
COLOUR_RED = (255, 0, 0)
COLOUR_ORANGE = (255, 128, 0)  

class EInkDisplay(Display):
    def __init__(self, configManager=None):
        self.logger = GetLogger("EInk")
        self.logger.debug("Starting EInk display driver initialization...")

        # Whether the finished image is turned 180 degrees on its way to the
        # panel. Defaults to on, which is what the case in this repo needs:
        # it holds the panel upside down. Without a ConfigManager (a bare
        # driver in a test or a script) the default still applies.
        self._rotate_180 = bool(
            configManager.Get("eink.rotate_180", True) if configManager is not None else True
        )
        if self._rotate_180:
            self.logger.debug("EInk output will be turned 180 degrees for the case.")

        try:
            epd_module = epaper.epaper('epd7in3f')
            self._display = epd_module.EPD()

            self._display.init()
            self._display.Clear()

            self._width = self._display.width
            self._height = self._display.height

            # Hand the panel back asleep before anyone writes to it, so every
            # update starts from the same state: SPI closed, panel powered
            # down. _writeToScreen wakes it and sleeps it again as a pair, and
            # leaving SPI open here would mean the first write opened it a
            # second time and leaked the first descriptor.
            self._display.sleep()
        except Exception as e:
            self.logger.error(f"Failed to initialize EInk display: {e}")
            self._display = None

            self._width = 800
            self._height = 480

        # Load fonts into memory.
        # TODO: We should provide a fallback here in case these can't be loaded.
        self._load_fonts()

        # Holds what's currently on the panel and if we need to update.
        # This ensures we aren't just updating the screen.
        self._last_state = None
        self._last_update_time = 0

        # Last, load the colour/livery cache into memory.
        self._load_aircraft_colour_list()

        if self._display is not None:
            self.logger.info("EInk display driver initialized.")

    def _load_fonts(self):
        # Load fonts for the flight display.
        self._fontFlightLarge = ImageFont.truetype(FONT_BOLD_PATH, 54)
        self._fontFlightSmall = ImageFont.truetype(FONT_BOLD_PATH, 20)
        self._fontFlightTiny = ImageFont.truetype(FONT_BOLD_PATH, 14)
        
        # City names under the airport codes, largest first: a long name steps
        # down a size before it is cut short.
        self._fontRouteCity = [ImageFont.truetype(FONT_BOLD_PATH, size) for size in (20, 18, 16)]

        # Load fonts for the idle display.
        self._fontIdleTitle = ImageFont.truetype(FONT_BOLD_PATH, 32)
        self._fontIdleSubTitle = ImageFont.truetype(FONT_BOLD_PATH, 14)
        self._fontIdleHeader = ImageFont.truetype(FONT_BOLD_PATH, 24)
        self._fontIdleRowBold = ImageFont.truetype(FONT_BOLD_PATH, 18)
        self._fontIdleRowRegular = ImageFont.truetype(FONT_BOLD_PATH, 16)
        self._fontIdleRowSmall = ImageFont.truetype(FONT_BOLD_PATH, 14)

    def _load_aircraft_colour_list(self, path=COLOUR_PATH):
        """
        Loads the aircraft colour list map into memory.
        By default we look in the colour path for the CSV
        """
        # Attempt to load the CSV into memory.
        try:
            with open(path, mode='r', encoding='utf-8') as colourFile:
                tempColourCache = {}

                reader = csv.DictReader(colourFile)
                for row in reader:
                    airline_code = row.get('icao', '').strip()
                    if airline_code:
                        # If the airline code was found, insert that entry into memory.
                        tempColourCache[airline_code] = {
                            "name": row.get('name', '').strip(),
                            "primary": ( 
                                int( row.get('primary_r', '0').strip() ), 
                                int( row.get('primary_g', '0').strip() ), 
                                int( row.get('primary_b', '0').strip() )
                            ),
                            "accent": ( 
                                int( row.get('accent_r', '0').strip() ), 
                                int( row.get('accent_g', '0').strip() ),
                                int( row.get('accent_b', '0').strip() ) 
                            ),
                            "logo": row.get('logo_filename', '').strip(),
                        }
        
            self._colour_cache = tempColourCache
            self.logger.info(f"Successfully loaded {len(tempColourCache)} airline colours into memory.")

        except Exception as e:
            self.logger.error(f"Error: Failed to load aircraft colour file: {e}")
            self._colour_cache = {}
        
        # Last, insert the fallback value.
        # This will be used if we can't load.
        self._colour_cache[GENERIC_AIRLINE_CODE] = {
            "name": "GENERAL AVIATION",
            "primary": COLOUR_GREEN,     # Green
            "accent": (0, 0, 0),        # Black
            "logo": "generic.png"      
        }

    def _get_centered_x(self, draw, text, font, area_start=0, area_width=None):
        """
        Calculates the X coordinate to perfectly center text within a specific column/area.
        If area_width is None, it defaults to the entire screen width.
        """
        if area_width is None:
            area_width = self._width
        
        # Get the bounding box of the text. Then calculate the centered X coordinate.
        bbox = draw.textbbox((0, 0), text, font=font)
        text_width = bbox[2] - bbox[0]
        return area_start + ((area_width - text_width) / 2)

    def _get_right_justified_x(self, draw, text, font, right_edge_x):
        bbox = draw.textbbox((0, 0), text, font=font)
        text_width = bbox[2] - bbox[0]
        return right_edge_x - text_width

    def _get_idle_separator_x_position(self):
        return 460
    
    def _get_ticket_stub_x_position(self):
        """
        Helper function to get the ticket stub x position.
        """
        return self._width - 240

    def _get_main_ticket_width(self):
        """
        Helper function to get the main ticket's width.
        """
        return self._get_ticket_stub_x_position() - 10
 
    def _should_update_screen(self, new_state=None):
        """
        True when `new_state` differs from what is on the panel.

        There is no timer here any more. The controller hands both displays the
        same paced frame (see DisplayGate), so a new state only arrives when
        the shared interval allows one.
        """
        return self._last_state != new_state

    def _fit_text(self, draw, text, fonts, max_width):
        """
        The largest of `fonts` that fits `text` into `max_width`. If none does,
        the smallest, with the text cut short and TRUNCATION_MARK on the end.
        Returns (text, font).
        """
        for font in fonts:
            if draw.textlength(text, font=font) <= max_width:
                return text, font

        font = fonts[-1]
        while text and draw.textlength(text + TRUNCATION_MARK, font=font) > max_width:
            text = text[:-1]
        return text.rstrip() + TRUNCATION_MARK, font

    def _draw_centered_text(self, draw, text, font, centre_x, y, fill):
        """
        Fits the text in a specified box position
        and ensures that it is centered.
        """
        width = draw.textlength(text, font=font)
        draw.text((centre_x - width / 2, y), text, font=font, fill=fill)

    def _draw_perforation_line(self, draw, start_coord, end_coord, fill_colour=(100,100,100), dash=10, space=8, width=3):
        """
        Calculates a dotted line from a start coordinate to an end coordinate with a specified
        width. This provides defaults for the dash options.
        """
        # Figure out the distance to draw and the number of dashes.
        x1, y1 = start_coord
        x2, y2 = end_coord
        distance = math.sqrt((x2 - x1)**2 + (y2 - y1)**2)
        dashes = int(distance / (dash + space))
        
        # For each dash, we need to draw it individually.
        # Compute the start x and y and then draw.
        for i in range(dashes):
            start_x = x1 + (x2 - x1) * (i * (dash + space) / distance)
            start_y = y1 + (y2 - y1) * (i * (dash + space) / distance)
            end_x = start_x + (x2 - x1) * (dash / distance)
            end_y = start_y + (y2 - y1) * (dash / distance)
            draw.line([(start_x, start_y), (end_x, end_y)], fill=fill_colour, width=width)
    
    def _draw_block_arrow(self, draw, x, y, width, height, fill_colour):
        """
        Draws a geometric analog arrow using standard polygons.
        """
        # Computes the height, width, and center y position of the stem. 
        stem_h = height * 0.35
        stem_w = width * 0.6
        stem_y = y + (height - stem_h) / 2
        
        # Draws the stem.
        draw.rectangle([x, stem_y, x + stem_w, stem_y + stem_h], fill=fill_colour)

        # Computes the head of the arrow. This is a sideways triangle.
        point_a = (x + stem_w, y)
        point_b = (x + width, y + height / 2)
        point_c = (x + stem_w, y + height)
        draw.polygon([point_a, point_b, point_c], fill=fill_colour)

    def _draw_procedural_barcode(self, draw, x_start, y_start, height=80, seed_text=""):
        """
        Draws a random barcode based on the input seed text. This will generate
        the same barcode any time the same seed text is used.
        """
        # Set the seed text.
        if seed_text != "":
            random.seed(seed_text)
        
        # Draw a random assortment of vertical lines based on the seed.
        current_x = x_start
        for _ in range(22):
            bar_width = random.choice([2, 4, 7])
            space_width = random.choice([3, 5])
            draw.rectangle([current_x, y_start, current_x + bar_width, y_start + height], fill=(0, 0, 0))
            current_x += bar_width + space_width

        # Reset the seed back to empty.
        random.seed()

    def _draw_idle_frame(self, draw, primary_colour, city_name):
        # Draw the top box and border for the idle frame.
        draw.rectangle([10, 10, self._width - 10, self._height - 10], outline=(0,0,0), width=3)
        draw.rectangle([10, 10, self._width - 10, 85], fill=primary_colour)
        
        # Determine the greeting based on the current hour.
        system_hour = datetime.now().hour
        if 5 <= system_hour < 12: 
            greeting_type = "Morning"
        elif 12 <= system_hour < 18: 
            greeting_type = "Afternoon"
        elif 18 <= system_hour < 23: 
            greeting_type = "Evening"
        else: 
            greeting_type = "Night"

        greeting = f"++  Good {greeting_type}, {city_name}!  ++"
        gx = self._get_centered_x(draw, greeting, self._fontIdleTitle)
        draw.text((gx, 22), greeting, font=self._fontIdleTitle, fill=(255,255,255))

        subtext = "SYSTEM STATUS // LOCAL AIRSPACE DETECTOR"
        sx = self._get_centered_x(draw, subtext, self._fontIdleSubTitle)
        draw.text((sx, 62), subtext, font=self._fontIdleSubTitle, fill=(255,255,255))
        
        # Last, create two boxes for the actual content.
        divider_x = self._get_idle_separator_x_position()
        self._draw_perforation_line(draw, (divider_x, 95), (divider_x, self._height - 20), dash=6, space=6, width=2)

    def _draw_idle_weather_section(self, draw, canvas, forecast_data, high_colour, low_colour):
        draw.text((30, 105), "4-DAY WEATHER FORECAST", font=self._fontIdleHeader, fill=(0,0,0))
        draw.text((30, 130), f"FOR {forecast_data.location_name.upper()}", font=self._fontIdleRowBold, fill=(0,0,0))
    
        start_y = 175
        row_height = 70
        
        # Iterate through the forecast and add each one-by-one.
        for i, data in enumerate(forecast_data.forecast):
            y = start_y + (i * row_height)
            
            # Day Label (Vertically centered at y + 20)
            draw.text((30, y + 20), data.day, font=self._fontIdleRowBold, fill=(0,0,0))
            
            # Icon Handling (60x60 icon positioned at y + 5)
            icon_x = 150
            icon_y = y + 5

            svg_path = pathlib.Path(os.path.join(WEATHER_PATH, get_svg_filename_from_code(data.icon)))
            temp_png_path = svg_path.with_suffix(".temp.png")
            
            try:
                svg_to_png(svg_path, temp_png_path, output_width=60, output_height=60, dpi=96)
                forecast_icon = Image.open(temp_png_path).convert("RGBA")
                canvas.paste(forecast_icon, (icon_x, icon_y), mask=forecast_icon)
            except Exception as e:
                self.logger.error(f"Failure adding weather icon to image: {e}")
            finally:
                if temp_png_path.exists():
                    temp_png_path.unlink()
                
            # Temperatures & Desc vertically aligned to match the icon center
            draw.text((225, y + 12), data.high, font=self._fontIdleRowBold, fill=high_colour)
            draw.text((285, y + 12), f"/ {data.low}", font=self._fontIdleRowBold, fill=low_colour)
            draw.text((225, y + 38), data.description, font=self._fontIdleRowSmall, fill=(0,0,0))
            
            # Dividing line moved to bottom of row (y + 68) so icons don't clip through
            if i < 3:
                draw.line([(30, y + 68), (430, y + 68)], fill=(0,0,0), width=1)

    def _draw_idle_statistics_section(self, draw, state_information):
        draw.text((485, 105), "RECEIVER", font=self._fontIdleHeader, fill=(0,0,0))
        draw.text((485, 130), "STATISTICS", font=self._fontIdleHeader, fill=(0,0,0))
        
        # Radar Graphic in upper right
        # (Section contained definition call integration)
        # Procedural helper to draw radar scope scoping scoping scoping scoping scoping scoping scoping scoping
        def draw_radar_icon(draw, cx, cy, radius=40):
            """Draws a retro air traffic control radar sweep."""
            # Outer arcs
            draw.arc([cx - radius, cy - radius, cx + radius, cy + radius], 180, 0, fill=(0,0,0), width=2)
            draw.arc([cx - radius*0.6, cy - radius*0.6, cx + radius*0.6, cy + radius*0.6], 180, 0, fill=(0,0,0), width=1)
            # Base line
            draw.line([(cx - radius - 5, cy), (cx + radius + 5, cy)], fill=(0,0,0), width=2)
            # Grid lines
            draw.line([(cx, cy), (cx - radius*0.7, cy - radius*0.7)], fill=(0,0,0), width=1)
            draw.line([(cx, cy), (cx + radius*0.7, cy - radius*0.7)], fill=(0,0,0), width=1)
            # Radar Sweep Wedge (Green fill)
            draw.polygon([(cx, cy), (cx + radius*0.8, cy - radius*0.5), (cx + radius*0.4, cy - radius*0.9)], fill=COLOUR_GREEN)
            # Center transmitter antenna tower
            draw.polygon([(cx - 3, cy), (cx + 3, cy), (cx, cy - 12)], fill=(0,0,0))
            
        draw_radar_icon(draw, cx=720, cy=150, radius=45)
        
        draw.line([(485, 165), (765, 165)], fill=(0,0,0), width=2)
        
        # Stats Grid - Right Justification Logic
        stats_y = 185
        spacing = 38
        right_edge_x = 760
        
        # Status
        status_text = "ACTIVE" if state_information.readsb_connected else "NOT RUNNING"
        status_colour = COLOUR_GREEN if status_text == "ACTIVE" else COLOUR_RED
        draw.text((485, stats_y), "Status:", font=self._fontIdleRowRegular, fill=(0,0,0))
        x_rj = self._get_right_justified_x(draw, status_text, self._fontIdleRowBold, right_edge_x)
        draw.text((x_rj, stats_y), status_text, font=self._fontIdleRowBold, fill=status_colour)
        
        # Radar Range
        status_text = f"{state_information.range}NM"
        draw.text((485, stats_y + spacing), "Radar Range:", font=self._fontIdleRowRegular, fill=(0,0,0))
        x_rj = self._get_right_justified_x(draw, status_text, self._fontIdleRowBold, right_edge_x)
        draw.text((x_rj, stats_y + spacing), status_text, font=self._fontIdleRowBold, fill=COLOUR_ORANGE)
        
        # Up-Time
        uptime_text = state_information.uptime
        draw.text((485, stats_y + (spacing * 2)), "Up-Time:", font=self._fontIdleRowRegular, fill=(0,0,0))
        x_rj = self._get_right_justified_x(draw, uptime_text, self._fontIdleRowRegular, right_edge_x)
        draw.text((x_rj, stats_y + (spacing * 2)), uptime_text, font=self._fontIdleRowRegular, fill=(0,0,0))
        
        # Total Flights Today
        flights_today = state_information.daily_seen
        draw.text((485, stats_y + (spacing * 3)), "Today's Flights:", font=self._fontIdleRowRegular, fill=(0,0,0))
        x_rj = self._get_right_justified_x(draw, f"{flights_today}", self._fontIdleRowBold, right_edge_x)
        draw.text((x_rj, stats_y + (spacing * 3)), f"{flights_today}", font=self._fontIdleRowBold, fill=COLOUR_BLUE)
        
        # Total Flights All Time
        flights_total = state_information.total_seen
        draw.text((485, stats_y + (spacing * 4)), "Total Flights:", font=self._fontIdleRowRegular, fill=(0,0,0))
        x_rj = self._get_right_justified_x(draw, f"{flights_total}", self._fontIdleRowBold, right_edge_x)
        draw.text((x_rj, stats_y + (spacing * 4)), f"{flights_total}", font=self._fontIdleRowBold, fill=COLOUR_BLUE)

    def _draw_idle_tooltext_section(self, draw, tooltip_colour):
        # Dimensions for tooltext box.
        # Hardcoded to be at bottom right of screen.
        # TODO: We should have it fill out based on the screen's height and width.
        box_x1, box_y1 = 485, 385
        box_x2, box_y2 = 775, 455
        
        # Draw the tooltip box.
        draw.rectangle([box_x1, box_y1, box_x2, box_y2], fill=tooltip_colour, outline=(0,0,0), width=2)
        draw.rectangle([box_x1 + 3, box_y1 + 3, box_x2 - 3, box_y2 - 3], outline=(255,255,255), width=1)
        
        # Tooltip Text (Reflowed and Centered inside orange box)
        top_text = "No planes detected via ADS-B!"
        subtitle_text = "Searching..." 
        top_x = self._get_centered_x(draw, top_text, self._fontIdleRowSmall, area_start=box_x1, area_width=(box_x2 - box_x1))
        sub_x = self._get_centered_x(draw, subtitle_text, self._fontIdleRowBold, area_start=box_x1, area_width=(box_x2 - box_x1))
        draw.text((top_x, box_y1 + 10), top_text, font=self._fontIdleRowSmall, fill=(0,0,0))
        draw.text((sub_x, box_y1 + 34), subtitle_text, font=self._fontIdleRowBold, fill=(0,0,0))
    
    def _draw_ticket_frame(self, draw, primary_colour):
        """
        Draws the actual unfilled ticket template.
        This creates a ticket with no other data.
        """
        # Draw the outer border and top frame.
        draw.rectangle([10, 10, self._width - 10, self._height - 10], outline=(0,0,0), width=4)
        draw.rectangle([10, 10, self._width - 10, 75], fill=primary_colour)
    
        # Vertically center the header text.
        # Assume we are writing a 65 height top frame.
        header_text = "BOARDING PASS  //  LOCAL AIRSPACE DETECTOR"
        bbox = draw.textbbox((0, 0), header_text, font=self._fontFlightSmall)
        text_height = bbox[3] - bbox[1]
        header_y = 10 + ((65 - text_height) / 2)
        draw.text([30, header_y], header_text, font=self._fontFlightSmall, fill=(255, 255, 255))

        # Create the ticket stub portion.
        # The perforation line is 240px from the end.
        stub_x = self._get_ticket_stub_x_position()
        self._draw_perforation_line(draw, (stub_x, 75), (stub_x, self._height - 10), dash=12, space=6, width=2)

        # Last, writ the receipt text on the stub.
        draw.text([stub_x + 20, 95], "FLIGHT RECEIPT", font=self._fontFlightTiny, fill=(0,0,0))
        self._draw_perforation_line(draw, (stub_x + 15, 120), (self._width - 15, 120), dash=4, space=4, width=1)

    def _draw_ticket_main_section(self, draw, primary_colour, accent_colour, flight_num, airline_name, origin, dest,
                                      origin_city="", origin_name="", dest_city="", dest_name=""):
        """
        Draws the main section of the ticket. This includes the flight number, airline, origin and destination, and
        data columns at the bottom of the ticket.

        The route is laid out as two columns, origin on the left and
        destination on the right with the arrow between them. Under each
        airport code go its city and its airport name, centred in that half of
        the ticket. A city too wide for its half steps down a font size or two
        and is then cut short; the airport name stays one line and is cut
        short with "..." straight away.
        """
        main_width = self._get_main_ticket_width()

        # Write the flight code and airline
        draw.text([35, 100], "FLIGHT NO:", font=self._fontFlightTiny, fill=(0,0,0))
        draw.text([35, 120], f"{flight_num}", font=self._fontFlightLarge, fill=(0,0,0))
        draw.text([35, 185], f"OPERATED BY: {airline_name}", font=self._fontFlightTiny, fill=primary_colour)

        # Write the route information box.
        draw.text([35, 230], "ROUTING:", font=self._fontFlightTiny, fill=(0,0,0))

        # Two columns either side of a centred arrow.
        left, right = 20, main_width
        middle = (left + right) / 2
        arrow_width = 70
        arrow_gap = 12
        column_width = (right - left) / 2 - arrow_width / 2 - arrow_gap
        origin_x = left + column_width / 2
        dest_x = right - column_width / 2

        route_y = 250
        self._draw_centered_text(draw, origin, self._fontFlightLarge, origin_x, route_y, (0,0,0))
        
        # Draw the route arrow between the two ICAO/IATA codes.
        self._draw_block_arrow(draw, middle - arrow_width / 2, route_y + 17, arrow_width, 30, accent_colour)
        self._draw_centered_text(draw, dest, self._fontFlightLarge, dest_x, route_y, (0,0,0))

        # City, then airport name, under each code. Black rather than the
        # airline colour: small coloured text on the seven-colour panel loses
        # too much contrast (WestJet's comes out green).
        for city, name, centre_x in ((origin_city, origin_name, origin_x), (dest_city, dest_name, dest_x)):
            y = route_y + 68
            if city and city != UNKNOWN:
                text, font = self._fit_text(draw, city.upper(), self._fontRouteCity, column_width)
                self._draw_centered_text(draw, text, font, centre_x, y, (0,0,0))
                y += 26
            if name and name != UNKNOWN:
                text, font = self._fit_text(draw, name.upper(), [self._fontFlightTiny], column_width)
                self._draw_centered_text(draw, text, font, centre_x, y, (0,0,0))

    def _draw_ticket_bottom_section(self, draw, primary_colour, altitude, heading, gs):
        """
        Draws three equal bottom columns for holding altitude, heading, and ground
        speed.
        """
        # Determine the header y top and value y top.
        # We'll have three columns so split the width.
        grid_y_top = 405
        grid_y_val = 430
        col_width = (self._get_main_ticket_width() - 20) / 3

        # Column 1 (Altitude)
        col1_start = 10
        draw.text(
            (self._get_centered_x(draw, "ALTITUDE", self._fontFlightTiny, col1_start, col_width), grid_y_top),
            "ALTITUDE", font=self._fontFlightTiny, fill=primary_colour
        )
        draw.text(
            (self._get_centered_x(draw, f"{altitude}", self._fontFlightSmall, col1_start, col_width), grid_y_val),
            f"{altitude}", font=self._fontFlightSmall, fill=(0,0,0)
        )

        # Column 2 (Heading)
        col2_start = 10 + col_width
        draw.text(
            (self._get_centered_x(draw, "HEADING", self._fontFlightTiny, col2_start, col_width), grid_y_top),
            "HEADING", font=self._fontFlightTiny, fill=primary_colour
        )
        draw.text(
            (self._get_centered_x(draw, f"{heading}", self._fontFlightSmall, col2_start, col_width), grid_y_val),
            f"{heading}", font=self._fontFlightSmall, fill=(0,0,0)
        )

        # Column 3 (Speed)
        col3_start = 10 + (col_width * 2)
        draw.text(
            (self._get_centered_x(draw, "SPEED", self._fontFlightTiny, col3_start, col_width), grid_y_top),
            "SPEED", font=self._fontFlightTiny, fill=primary_colour
        )
        draw.text(
            (self._get_centered_x(draw, f"{gs}", self._fontFlightSmall, col3_start, col_width), grid_y_val),
            f"{gs}", font=self._fontFlightSmall, fill=(0,0,0)
        )

    def _draw_ticket_stub_section(self, draw, canvas, flight_num, aircraft_type, logo_filename):
        """
        Writes data and logos to the ticket stub portion of the ticket.
        """
        # Get the size of the ticket stub.
        stub_x = self._get_ticket_stub_x_position()

        # Start by drawing the logo if it exists.
        logo_path = os.path.join(LOGO_PATH, f"{logo_filename}")
        try:
            logo = Image.open(logo_path).convert("RGBA")
            logo = logo.resize((80, 80))
            canvas.paste(logo, (int(stub_x + 75), 140), mask=logo) 
        except FileNotFoundError as e:
            self.logger.error(f"Error: Failed to load aircraft logo: {e}")
            pass

        # Write the aircraft information below the logo.
        draw.text([stub_x + 20, 230], "AIRCRAFT:", font=self._fontFlightTiny, fill=(0,0,0))
        draw.text([stub_x + 20, 255], f"{aircraft_type or "Unknown"}", font=self._fontFlightSmall, fill=(0,0,0))

        # Write the barcode at the bottom.
        self._draw_procedural_barcode(draw, stub_x + 30, 360, height=75, seed_text=flight_num)

    def _prepare_for_epd(self, canvas):
        """
        Forces the PIL image to snap to the exact 7-color ACeP palette
        without applying messy checkerboard dithering.
        """
        # Create a 7-color palette image
        pal_image = Image.new("P", (1, 1))
        
        # Corresponds to Waveshare's 7 colour epd palette.
        palette = [
            0, 0, 0,          # 0: Black
            255, 255, 255,    # 1: White
            0, 255, 0,        # 2: Green
            0, 0, 255,        # 3: Blue
            255, 0, 0,        # 4: Red
            255, 255, 0,      # 5: Yellow
            255, 128, 0,      # 6: Orange
        ] + [0] * (256 * 3 - 21)
        pal_image.putpalette(palette)
        
        #  Ensure we don't dither when converting.
        quantized_image = canvas.quantize(palette=pal_image, dither=Image.NONE)
        return quantized_image.convert("RGB")

    def _orient_for_panel(self, canvas):
        """
        Turns the finished canvas to match how the panel is mounted.

        Everything above draws in reading order, which keeps the layout code
        free of the case's orientation. This is the one place that knows the
        panel is upside down in it. ROTATE_180 is a pixel permutation rather
        than a resample, so nothing is softened on the way through.
        """
        if not getattr(self, "_rotate_180", False):
            return canvas
        return canvas.transpose(Image.ROTATE_180)

    def _writeToScreen(self, canvas) -> bool:
        """
        Pushes the finished canvas to the panel.

        Returns True only if the panel took the image. The callers record
        their throttle state on that, so a failed write is retried next cycle
        instead of being remembered as drawn.
        """
        if self._display is None:
            return False

        self.logger.debug("Preparing new image for EInk display...")
        clean_image = self._prepare_for_epd(self._orient_for_panel(canvas))

        # Waking the panel is not optional, and sleeping is not only a power
        # state. Waveshare's sleep() ends in epdconfig.module_exit(), which
        # calls SPI.close() and drops the panel's power pin -- so writing
        # without waking first writes to a closed file descriptor and raises
        # "[Errno 9] Bad file descriptor". The first update after start-up
        # worked and every one after it failed, which is why the screen
        # stopped at whatever it happened to be showing.
        #
        # init() re-opens SPI and re-runs the power-on sequence. It returns 0
        # on success and -1 if it could not bring the module up.
        try:
            if self._display.init() != 0:
                self.logger.error("EInk panel would not wake up. Skipping this update.")
                return False
        except Exception as e:
            self.logger.error(f"Failed to wake the EInk display: {e}")
            return False

        try:
            self._display.display(self._display.getbuffer(clean_image))
            self.logger.info("EInk display updated with new image. Going to sleep.")
            return True
        except Exception as e:
            # Caught here rather than left to the hardware loop: the loop
            # reports it as a bare "Hardware loop error" with no hint that the
            # display is the culprit, and a panel fault should not look like a
            # fault in the radar sweep.
            self.logger.error(f"Failed to write to the EInk display: {e}")
            return False
        finally:
            # Always hand it back asleep, failed write included. That closes
            # SPI, so the next cycle starts from the state init() expects
            # rather than leaking a descriptor per attempt.
            try:
                self._display.sleep()
            except Exception as e:
                self.logger.error(f"Failed to put the EInk display to sleep: {e}")

    def write_no_flight(self, state_info: StateInformation, forecast_data: Optional[WeatherForecast] = None):
        # Check if we should update the screen before beginning.
        # TODO: This will refuse to update once set. We need a better way to check this for a change.
        flight_state = "NO_FLIGHT"
        if self._should_update_screen(flight_state) is False:
            return

        # Check if the forecast data is set.
        if forecast_data is None:
            forecast_data = WeatherForecast(
                city_name="Unknown",
                location_name="Unknown, UNK",
                forecast=[]
            )
        
        # Next, if the forecast data is 
        # Creates a new canvas and drawing.
        canvas = Image.new('RGB', (self._width, self._height), (255, 255, 255))
        draw = ImageDraw.Draw(canvas)

        # Build our colour palette based on the idle section.
        # TODO: Figure out a better way for these.
        COLOUR_BLUE = (0, 0, 255)
        COLOUR_ORANGE = (255, 128, 0)

        # Build the initial idle frame.
        self._draw_idle_frame(draw, COLOUR_BLUE, forecast_data.city_name )

        # Next, draw the three main sections.
        self._draw_idle_weather_section(draw, canvas, forecast_data, COLOUR_ORANGE, COLOUR_BLUE)
        self._draw_idle_statistics_section(draw, state_info)
        self._draw_idle_tooltext_section(draw, COLOUR_ORANGE)

        # Everything is done! Write to the screen and update our state.
        # Only on a successful write: recording the state after a failed one
        # would make _should_update_screen suppress every retry until the
        # aircraft changed, turning one bad write into a frozen panel.
        if self._writeToScreen(canvas):
            self._last_state = flight_state
            self._last_update_time = time.time()

    def write_flight_data(self, aircraft: Aircraft):
        # Check if we should update the screen before beginning.
        flight_state = (aircraft.flight, aircraft.origin, aircraft.destination,
                        aircraft.origin_city, aircraft.origin_name,
                        aircraft.destination_city, aircraft.destination_name,
                        aircraft.altitude, aircraft.heading, aircraft.speed, aircraft.type)
        if self._should_update_screen(flight_state) is False:
            return

        # Creates a new canvas and drawing.
        canvas = Image.new('RGB', (self._width, self._height), (245, 245, 240))
        draw = ImageDraw.Draw(canvas)

        # Determine the colour palette for this ticket.
        # Use this by getting the first three digits of the flight number and looking in the colour cache.
        airline_icao_code = aircraft.flight[:3]
        if airline_icao_code not in self._colour_cache:
            airline_icao_code = GENERIC_AIRLINE_CODE
        
        primary_colour = self._colour_cache[airline_icao_code]['primary']
        accent_colour = self._colour_cache[airline_icao_code]['accent']
        airline_name = self._colour_cache[airline_icao_code]['name']
        logo_filename = self._colour_cache[airline_icao_code]['logo']

        # Build the initial ticket frame.
        self._draw_ticket_frame(draw, primary_colour)

        # Next draw the main part of the ticket frame
        # and other data columns.
        self._draw_ticket_main_section(draw, primary_colour, accent_colour, aircraft.flight, airline_name,
                                       aircraft.origin, aircraft.destination,
                                       origin_city=aircraft.origin_city, origin_name=aircraft.origin_name,
                                       dest_city=aircraft.destination_city, dest_name=aircraft.destination_name)
        self._draw_ticket_bottom_section(draw, primary_colour, aircraft.altitude, aircraft.heading, aircraft.speed)

        # Draw the ticket stub data.
        self._draw_ticket_stub_section(draw, canvas, aircraft.flight, aircraft.type, logo_filename)

        # Everything is done! Write to the screen and update our state.
        # See write_no_flight: the state is recorded only if the panel took it.
        if self._writeToScreen(canvas):
            self._last_state = flight_state
            self._last_update_time = time.time()

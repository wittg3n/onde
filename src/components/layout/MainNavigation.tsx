import { motion, useReducedMotion } from "framer-motion";
import { House, Compass, Library } from "lucide-react";
import { NavLink } from "react-router";

const navItems = [
  {
    label: "Home",
    path: "/",
    icon: House,
    end: true,
  },
  {
    label: "Discover",
    path: "/discover",
    icon: Compass,
    end: false,
  },
  {
    label: "Library",
    path: "/library",
    icon: Library,
    end: false,
  },
];

export function MainNavigation() {
  const reduceMotion = useReducedMotion();

  return (
    <nav className="main-navigation" aria-label="Main navigation">
      {navItems.map(({ label, path, icon: Icon, end }) => (
        <NavLink
          key={path}
          to={path}
          end={end}
          aria-label={label}
          title={label}
          className="main-navigation-item"
        >
          {({ isActive }) => (
            <>
              <Icon className="main-navigation-icon" aria-hidden="true" />

              <motion.span
                initial={false}
                animate={{
                  width: isActive ? 60 : 0,
                  opacity: isActive ? 1 : 0,
                  marginLeft: isActive ? 6 : 0,
                }}
                transition={
                  reduceMotion
                    ? { duration: 0 }
                    : {
                        width: {
                          type: "spring",
                          stiffness: 350,
                          damping: 32,
                        },
                        opacity: {
                          duration: 0.18,
                        },
                        marginLeft: {
                          duration: 0.18,
                        },
                      }
                }
                className="main-navigation-label"
                aria-hidden="true"
              >
                {label}
              </motion.span>
            </>
          )}
        </NavLink>
      ))}
    </nav>
  );
}

export default MainNavigation;

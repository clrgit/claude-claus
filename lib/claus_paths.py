# Where the files of claus are. The one setting is HOME, made by the command
# (bin/claus) and handed on in the environment: the repository when claus is
# run from it, the directory of the package when it is installed
import os

HOME = os.environ.get('CLAUS_HOME') or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
COMMAND = os.path.join(HOME, 'bin', 'claus')
if not os.path.isfile(COMMAND): COMMAND = '/usr/bin/claus'      # installed by the rpm
SKILL = os.path.join(HOME, 'plugin', 'skills', 'claus', 'SKILL.md')

def template(name): return os.path.join(HOME, 'template', name)

SHARE_DOC = '/usr/share/doc/claude-claus'        # where the rpm puts README.md and doc/
def docs():
    # the documentation of claus itself, not of the project: (README.md, the doc directory),
    # those of HOME when it has them (the repository), else those of the package
    readme, d = os.path.join(HOME, 'README.md'), os.path.join(HOME, 'doc')
    if os.path.isfile(readme) and os.path.isdir(d): return readme, d
    return os.path.join(SHARE_DOC, 'README.md'), os.path.join(SHARE_DOC, 'doc')
